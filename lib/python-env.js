/**
 * First-run venv bootstrap for the bundled Python scrapers.
 *
 * Detects python3, creates a venv, installs `python/requirements.txt`.
 * Caches the requirements hash at `<venv>/.installed-<sha>` so re-bootstrap
 * only happens when requirements change.
 *
 * Venv location:
 *   $AK_IMAGE_SCRAPE_VENV   — explicit override (CI, tests)
 *   $XDG_CACHE_HOME/ak-image-scrape/venv  — Linux convention
 *   ~/.cache/ak-image-scrape/venv         — fallback
 *
 * The venv is NOT placed inside the package directory: that location may be
 * read-only when installed globally (`npm install -g`) or via npx.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const REQUIREMENTS = path.join(REPO_ROOT, 'python', 'requirements.txt');

/**
 * Resolve the venv location. Honors override env vars; falls back to user cache dir.
 * @returns {string}
 */
function resolveVenvDir() {
	if (process.env.AK_IMAGE_SCRAPE_VENV) return path.resolve(process.env.AK_IMAGE_SCRAPE_VENV);
	const cacheRoot = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
	return path.join(cacheRoot, 'ak-image-scrape', 'venv');
}

const VENV_DIR = resolveVenvDir();

/**
 * Run a command and stream output. Resolves with exit code.
 * @param {string} cmd
 * @param {string[]} args
 * @param {{cwd?: string, verbose?: boolean}} opts
 * @returns {Promise<number>}
 */
async function run(cmd, args, { cwd = REPO_ROOT, verbose = false } = {}) {
	const child = spawn(cmd, args, {
		cwd,
		stdio: verbose ? 'inherit' : ['ignore', 'pipe', 'pipe'],
	});
	if (!verbose) {
		child.stdout?.on('data', () => {}); // drain
		child.stderr?.on('data', () => {});
	}
	const [code] = await once(child, 'exit');
	return code ?? 1;
}

/**
 * Detect a usable python3 interpreter on the system.
 * @returns {Promise<string>}
 */
async function detectPython() {
	for (const candidate of ['python3', 'python']) {
		const code = await run(candidate, ['--version']);
		if (code === 0) return candidate;
	}
	throw new Error('No python3/python interpreter found on PATH. Install Python 3.10+ first.');
}

/**
 * SHA256 of requirements.txt content, used as cache key.
 * @returns {Promise<string>}
 */
async function requirementsHash() {
	const content = await fs.readFile(REQUIREMENTS, 'utf-8');
	return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

async function pathExists(p) {
	try { await fs.access(p); return true; } catch { return false; }
}

/**
 * Ensure venv exists and matches current requirements. Idempotent.
 * @param {{verbose?: boolean}} [opts]
 * @returns {Promise<{python: string, venvDir: string}>} Path to venv python binary
 */
export async function ensurePythonVenv({ verbose = false } = {}) {
	const hash = await requirementsHash();
	const marker = path.join(VENV_DIR, `.installed-${hash}`);
	const venvPython = path.join(VENV_DIR, 'bin', 'python');

	if (await pathExists(marker) && await pathExists(venvPython)) {
		if (verbose) console.error(`[ak-image-scrape] venv up to date (${hash}) at ${VENV_DIR}`);
		return { python: venvPython, venvDir: VENV_DIR };
	}

	console.error(`[ak-image-scrape] First-run setup: installing Python deps to ${VENV_DIR} (~60-120s)`);
	const py = await detectPython();

	// Wipe any partial/stale venv
	if (await pathExists(VENV_DIR)) {
		await fs.rm(VENV_DIR, { recursive: true, force: true });
	}

	// Ensure parent dir exists (needed when ~/.cache/ak-image-scrape/ is fresh)
	await fs.mkdir(path.dirname(VENV_DIR), { recursive: true });

	// Create venv
	let code = await run(py, ['-m', 'venv', VENV_DIR], { verbose });
	if (code !== 0) throw new Error(`venv creation failed (exit ${code})`);

	// Upgrade pip
	const pip = path.join(VENV_DIR, 'bin', 'pip');
	code = await run(pip, ['install', '--quiet', '--upgrade', 'pip'], { verbose });
	if (code !== 0) throw new Error(`pip upgrade failed (exit ${code})`);

	// Install requirements
	code = await run(pip, ['install', '--quiet', '-r', REQUIREMENTS], { verbose });
	if (code !== 0) throw new Error(`pip install failed (exit ${code}) — see ${REQUIREMENTS}`);

	// Mark success
	await fs.writeFile(marker, `${new Date().toISOString()}\n`);
	console.error(`[ak-image-scrape] venv ready at ${VENV_DIR}`);

	return { python: venvPython, venvDir: VENV_DIR };
}

export { REPO_ROOT, VENV_DIR };
