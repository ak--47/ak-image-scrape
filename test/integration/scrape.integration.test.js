/**
 * Integration: real network calls to each scraper source.
 * Each test asserts ≥ 3 images downloaded for "red apple" with --per-query 5.
 *
 * Skipped unless RUN_INTEGRATION=1. Tagged @network.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const skipIf = process.env.RUN_INTEGRATION ? describe : describe.skip;

const IMG_RX = /\.(jpg|jpeg|png|webp|gif|bmp)$/i;

async function countImages(dir) {
	try {
		const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
		return entries.filter(e => e.isFile() && IMG_RX.test(e.name)).length;
	} catch {
		return 0;
	}
}

async function runScrapeSource(scriptName, extraArgs, outDirName) {
	const { ensurePythonVenv } = await import('../../lib/python-env.js');
	const { python } = await ensurePythonVenv();
	const out = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-int-'));
	const script = path.join(REPO_ROOT, 'python', scriptName);
	const r = spawnSync(python, [
		script,
		'--query', 'red apple',
		'--per-query', '5',
		'--min-dim', '100',
		'--out', out,
		...extraArgs,
	], { encoding: 'utf-8', timeout: 120_000 });

	const count = await countImages(path.join(out, outDirName));
	await fs.rm(out, { recursive: true, force: true });
	return { count, stderr: r.stderr, status: r.status };
}

skipIf('scrape integration @network', () => {
	it('bing (icrawler) downloads ≥3 images', async () => {
		const r = await runScrapeSource('scrape_icrawler.py', ['--engine', 'bing'], 'bing');
		expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
	}, 180_000);

	it('baidu (icrawler) downloads ≥3 images', async () => {
		const r = await runScrapeSource('scrape_icrawler.py', ['--engine', 'baidu'], 'baidu');
		expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
	}, 180_000);

	it('ddgs downloads ≥3 images', async () => {
		const r = await runScrapeSource('scrape_ddgs.py', [], 'ddgs');
		expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
	}, 180_000);

	it('jjlimm (selenium-bing) downloads ≥3 images', async () => {
		const r = await runScrapeSource('scrape_jjlimm.py', [], 'jjlimm');
		expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
	}, 240_000);

	it('gallerydl downloads ≥3 images', async () => {
		const r = await runScrapeSource('scrape_gallerydl.py', [], 'gallerydl');
		expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
	}, 240_000);
});
