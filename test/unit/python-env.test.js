import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Mock spawn before importing module under test
vi.mock('node:child_process', () => ({
	spawn: vi.fn(),
}));

const { spawn } = await import('node:child_process');

/**
 * Make a fake child process that emits 'exit' with the given code.
 * @param {number} code
 */
function fakeChild(code) {
	const child = new EventEmitter();
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	setImmediate(() => child.emit('exit', code));
	return child;
}

describe('ensurePythonVenv', () => {
	let tmpVenv;

	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		// Sandbox venv into a temp location so tests don't touch user's ~/.cache
		tmpVenv = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-env-')), 'venv');
		process.env.AK_IMAGE_SCRAPE_VENV = tmpVenv;
	});

	afterEach(async () => {
		delete process.env.AK_IMAGE_SCRAPE_VENV;
		await fs.rm(path.dirname(tmpVenv), { recursive: true, force: true });
	});

	it('honors AK_IMAGE_SCRAPE_VENV env override', async () => {
		const { VENV_DIR } = await import('../../lib/python-env.js');
		expect(VENV_DIR).toBe(tmpVenv);
	});

	it('skips bootstrap if marker file matches requirements hash', async () => {
		spawn.mockImplementation(() => fakeChild(0));

		const { ensurePythonVenv, REPO_ROOT, VENV_DIR } = await import('../../lib/python-env.js');
		const reqPath = path.join(REPO_ROOT, 'python', 'requirements.txt');
		const reqContent = await fs.readFile(reqPath, 'utf-8');

		const { createHash } = await import('node:crypto');
		const hash = createHash('sha256').update(reqContent).digest('hex').slice(0, 16);
		const marker = path.join(VENV_DIR, `.installed-${hash}`);
		const venvPython = path.join(VENV_DIR, 'bin', 'python');

		// Pre-create marker + venv binary
		await fs.mkdir(path.dirname(venvPython), { recursive: true });
		await fs.writeFile(venvPython, '#!/bin/sh\n');
		await fs.writeFile(marker, 'cached\n');

		const result = await ensurePythonVenv();
		expect(result.python).toBe(venvPython);
		// spawn should NOT have been called for venv creation
		expect(spawn).not.toHaveBeenCalled();
	});

	it('runs venv create + pip install if marker missing', async () => {
		// Mock spawn: detect `-m venv` calls and actually create the dir, so subsequent
		// marker write succeeds (real `python -m venv` would create it).
		spawn.mockImplementation((cmd, args) => {
			if (args && args.includes('-m') && args.includes('venv')) {
				const target = args[args.length - 1];
				fs.mkdir(target, { recursive: true }).catch(() => {});
			}
			return fakeChild(0);
		});

		const { ensurePythonVenv } = await import('../../lib/python-env.js');
		await ensurePythonVenv();

		// Should have called: python3 --version, python3 -m venv, pip upgrade, pip install
		const calls = spawn.mock.calls.map(c => `${c[0]} ${c[1].join(' ')}`);
		expect(calls.some(c => c.includes('--version'))).toBe(true);
		expect(calls.some(c => c.includes('-m venv'))).toBe(true);
		expect(calls.some(c => c.includes('pip install --quiet --upgrade pip'))).toBe(true);
		expect(calls.some(c => c.includes('-r'))).toBe(true);
	});

	it('throws if no python interpreter found', async () => {
		spawn.mockImplementation(() => fakeChild(127));
		const { ensurePythonVenv } = await import('../../lib/python-env.js');
		await expect(ensurePythonVenv()).rejects.toThrow(/No python3\/python interpreter/);
	});

	it('throws if venv creation fails', async () => {
		// First call (--version) succeeds, second (venv create) fails
		let n = 0;
		spawn.mockImplementation(() => fakeChild(n++ === 0 ? 0 : 1));

		const { ensurePythonVenv } = await import('../../lib/python-env.js');
		await expect(ensurePythonVenv()).rejects.toThrow(/venv creation failed/);
	});

	it('falls back to ~/.cache when no env override', async () => {
		delete process.env.AK_IMAGE_SCRAPE_VENV;
		delete process.env.XDG_CACHE_HOME;
		vi.resetModules();
		const { VENV_DIR } = await import('../../lib/python-env.js');
		expect(VENV_DIR).toBe(path.join(os.homedir(), '.cache', 'ak-image-scrape', 'venv'));
	});
});
