/**
 * Subprocess orchestrator for Python scrapers.
 *
 * Spawns one Python process per source in parallel (bounded by `concurrency`).
 * Each subprocess writes images into <rawDir>/<source>/<query-slug>/.
 * stdout/stderr captured per-source to <logsDir>/<source>.log.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import pLimit from 'p-limit';
import { REPO_ROOT } from './python-env.js';

/**
 * Source registry. Add new sources here.
 *
 * Each entry: { script, extraArgs, outDirName }
 *   - script: filename in python/ directory
 *   - extraArgs: additional args appended after standard --query/--per-query/etc.
 *   - outDirName: subfolder under <rawDir> (matches what the script writes into)
 *
 * To add a new source: see docs/ADDING_SOURCES.md.
 */
export const SOURCES = {
	bing: { script: 'scrape_icrawler.py', extraArgs: ['--engine', 'bing'], outDirName: 'bing' },
	baidu: { script: 'scrape_icrawler.py', extraArgs: ['--engine', 'baidu'], outDirName: 'baidu' },
	ddgs: { script: 'scrape_ddgs.py', extraArgs: [], outDirName: 'ddgs' },
	jjlimm: { script: 'scrape_jjlimm.py', extraArgs: [], outDirName: 'jjlimm' },
	gallerydl: { script: 'scrape_gallerydl.py', extraArgs: [], outDirName: 'gallerydl' },
};

export const ALL_SOURCES = Object.keys(SOURCES);

/**
 * @typedef {Object} ScrapeOptions
 * @property {string} python              Path to venv python binary
 * @property {string[]} queries           Search queries
 * @property {number} perQuery            Images per query per source
 * @property {number} minDim              Min width/height (passed to Python; final filter in postprocess)
 * @property {string} rawDir              Output root for raw images
 * @property {string} logsDir             Per-source log destination
 * @property {string[]} sources           Subset of ALL_SOURCES to run
 * @property {number} concurrency         Max parallel subprocesses
 * @property {boolean} [verbose]
 */

/**
 * Spawn a Python scraper subprocess and stream output to a log file.
 * @param {string} python
 * @param {string} script
 * @param {string[]} args
 * @param {string} logFile
 * @returns {Promise<{code: number, log: string}>}
 */
async function runPython(python, script, args, logFile) {
	const log = createWriteStream(logFile, { flags: 'w' });
	const child = spawn(python, [script, ...args], {
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	child.stdout.pipe(log, { end: false });
	child.stderr.pipe(log, { end: false });
	const [code] = await once(child, 'exit');
	await new Promise(res => log.end(res));
	return { code: code ?? 1, log: logFile };
}

/**
 * Build the standard --query/... arg list for a source.
 * @param {ScrapeOptions} opts
 */
function buildArgs(opts) {
	const args = [];
	for (const q of opts.queries) {
		args.push('--query', q);
	}
	args.push('--per-query', String(opts.perQuery));
	args.push('--min-dim', String(opts.minDim));
	args.push('--out', opts.rawDir);
	return args;
}

/**
 * Run all configured scrapers in parallel.
 * @param {ScrapeOptions} opts
 * @returns {Promise<Array<{source: string, code: number, log: string, count: number}>>}
 */
export async function scrapeAll(opts) {
	await fs.mkdir(opts.rawDir, { recursive: true });
	await fs.mkdir(opts.logsDir, { recursive: true });

	const limit = pLimit(opts.concurrency);
	const baseArgs = buildArgs(opts);
	const tasks = opts.sources.map(source => limit(async () => {
		const conf = SOURCES[source];
		if (!conf) throw new Error(`Unknown source: ${source}. Valid: ${ALL_SOURCES.join(', ')}`);
		const script = path.join(REPO_ROOT, 'python', conf.script);
		const args = [...baseArgs, ...conf.extraArgs];
		const logFile = path.join(opts.logsDir, `${source}.log`);
		console.error(`[scrape] launching ${source} (${opts.queries.length} queries × ${opts.perQuery})`);
		const result = await runPython(opts.python, script, args, logFile);
		const count = await countImages(path.join(opts.rawDir, conf.outDirName));
		console.error(`[scrape] ${source} done (exit ${result.code}, ${count} images)`);
		return { source, ...result, count };
	}));

	return Promise.all(tasks);
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);

/**
 * Count image files recursively under a directory.
 * @param {string} dir
 * @returns {Promise<number>}
 */
async function countImages(dir) {
	let n = 0;
	try {
		const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
		for (const e of entries) {
			if (e.isFile() && IMAGE_EXTS.has(path.extname(e.name).toLowerCase())) n++;
		}
	} catch {
		// dir may not exist if scraper failed before creating it
	}
	return n;
}

export { countImages, IMAGE_EXTS };
