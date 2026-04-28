/**
 * Integration: actually create venv + install requirements in a temp REPO_ROOT.
 * Skipped unless RUN_INTEGRATION=1.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const skipIf = process.env.RUN_INTEGRATION ? describe : describe.skip;

skipIf('python-env integration', () => {
	it('venv binary works after bootstrap', async () => {
		// Lazy-import to avoid running on suite collection
		const { ensurePythonVenv, VENV_DIR } = await import('../../lib/python-env.js');
		const result = await ensurePythonVenv({ verbose: false });
		expect(result.python).toBe(path.join(VENV_DIR, 'bin', 'python'));

		// Verify python actually runs
		const r = spawnSync(result.python, ['-c', 'import sys; print(sys.version_info[0])'], {
			encoding: 'utf-8',
		});
		expect(r.status).toBe(0);
		expect(r.stdout.trim()).toBe('3');
	}, 180_000);

	it('each scraper script imports cleanly', async () => {
		const { ensurePythonVenv } = await import('../../lib/python-env.js');
		const { python } = await ensurePythonVenv();
		const scripts = [
			'scrape_icrawler.py',
			'scrape_ddgs.py',
			'scrape_jjlimm.py',
			'scrape_gallerydl.py',
		];
		for (const s of scripts) {
			const file = path.join(REPO_ROOT, 'python', s);
			const r = spawnSync(python, [file, '--help'], { encoding: 'utf-8' });
			expect(r.status, `${s} --help failed: ${r.stderr}`).toBe(0);
		}
	}, 60_000);
});
