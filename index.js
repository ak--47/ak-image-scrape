/**
 * ak-image-scrape — programmatic entry point.
 *
 * Pipeline: ensurePythonVenv → scrapeAll → dedupAndFilter → [curate?] → normalizePngs → [uploadToGcs?]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePythonVenv } from './lib/python-env.js';
import { scrapeAll, ALL_SOURCES, SOURCES } from './lib/scrape.js';
import { dedupAndFilter } from './lib/postprocess.js';
import { curate } from './lib/curate.js';
import { normalizePngs } from './lib/normalize.js';
import { uploadToGcs } from './lib/gcs.js';

/**
 * @typedef {Object} RunOptions
 * @property {string} query                Primary search query (used for default curation prompt)
 * @property {string[]} [queries]          Additional queries; defaults to [query]
 * @property {string} [out]                Output dir (default ./scraped)
 * @property {number} [perQuery]           Default 100
 * @property {number} [minDim]             Default 600
 * @property {string[]} [sources]          Default ALL_SOURCES
 * @property {string} [prefix]             Output filename prefix (default 'img')
 * @property {number} [concurrency]        Parallel scraper subprocesses (default 5)
 * @property {boolean} [curate]            Enable AI curation
 * @property {string} [curateModel]
 * @property {string} [curatePromptFile]
 * @property {number} [curateConcurrency]
 * @property {string} [vertexProject]
 * @property {string} [vertexRegion]
 * @property {string} [gcsBucket]          gs://... destination
 * @property {number} [gcsConcurrency]
 * @property {boolean} [resume]            Re-use curation cache (default true)
 * @property {boolean} [verbose]
 * @property {boolean} [dryRun]
 */

/**
 * @typedef {Object} RunResult
 * @property {string} outDir              Local final output (PNGs)
 * @property {number} count               Number of PNGs in final output
 * @property {object} stages              Per-stage stats
 */

/**
 * Run the full scrape → [curate] → normalize → [upload] pipeline.
 * @param {RunOptions} opts
 * @returns {Promise<RunResult>}
 */
export async function run(opts) {
	if (!opts.query) throw new Error('opts.query is required');

	const queries = opts.queries && opts.queries.length ? opts.queries : [opts.query];
	const sources = opts.sources && opts.sources.length ? opts.sources : ALL_SOURCES;
	for (const s of sources) {
		if (!SOURCES[s]) throw new Error(`Unknown source: ${s}. Valid: ${ALL_SOURCES.join(', ')}`);
	}

	const outBase = path.resolve(opts.out ?? './scraped');
	const rawDir = path.join(outBase, '_raw');
	const poolDir = path.join(outBase, '_pool');
	const finalDir = path.join(outBase, 'final');
	const logsDir = path.join(outBase, '_logs');
	await fs.mkdir(outBase, { recursive: true });

	const stages = /** @type {any} */ ({});

	if (opts.dryRun) {
		console.error('[dry-run] would scrape:', { queries, sources, perQuery: opts.perQuery ?? 100 });
		console.error('[dry-run] would write to:', outBase);
		if (opts.curate) console.error('[dry-run] would curate via', opts.curateModel ?? 'gemini-3.1-flash-lite-preview');
		if (opts.gcsBucket) console.error('[dry-run] would upload to:', opts.gcsBucket);
		return { outDir: finalDir, count: 0, stages };
	}

	// 1. Ensure Python venv
	const { python } = await ensurePythonVenv({ verbose: opts.verbose });

	// 2. Scrape
	stages.scrape = await scrapeAll({
		python,
		queries,
		perQuery: opts.perQuery ?? 100,
		minDim: opts.minDim ?? 600,
		rawDir,
		logsDir,
		sources,
		concurrency: opts.concurrency ?? 5,
		verbose: opts.verbose,
	});

	// 3. Dedup + filter
	stages.postprocess = await dedupAndFilter({
		rawDir,
		poolDir,
		minDim: opts.minDim ?? 600,
		verbose: opts.verbose,
	});
	console.error(`[postprocess] kept=${stages.postprocess.kept}  too_small=${stages.postprocess.tooSmall}  dup=${stages.postprocess.duplicates}  err=${stages.postprocess.unreadable}`);

	let surviving = stages.postprocess.files;

	// 4. Curate (optional)
	if (opts.curate) {
		stages.curate = await curate({
			query: opts.query,
			files: surviving,
			outDir: outBase,
			curatePromptFile: opts.curatePromptFile,
			model: opts.curateModel,
			concurrency: opts.curateConcurrency ?? 8,
			vertexProject: opts.vertexProject,
			vertexRegion: opts.vertexRegion,
			resume: opts.resume,
			verbose: opts.verbose,
		});
		surviving = stages.curate.keeps;
	}

	// 5. Normalize to PNG + rename
	stages.normalize = await normalizePngs({
		files: surviving,
		outDir: finalDir,
		prefix: opts.prefix ?? 'img',
		verbose: opts.verbose,
	});
	console.error(`[normalize] wrote ${stages.normalize.count} PNGs to ${finalDir}`);

	// 6. Upload to GCS (optional)
	if (opts.gcsBucket) {
		stages.gcs = await uploadToGcs({
			files: stages.normalize.files,
			gcsUri: opts.gcsBucket,
			concurrency: opts.gcsConcurrency,
			verbose: opts.verbose,
		});
	}

	return { outDir: finalDir, count: stages.normalize.count, stages };
}

export { ALL_SOURCES, SOURCES };
