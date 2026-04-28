/**
 * Dedup + min-dim filter.
 *
 * Walks <rawDir>/<source>/<query-slug>/ for all images, computes perceptual hash
 * via sharp-phash, drops near-duplicates (Hamming ≤ 5) and undersized images.
 * Survivors copied into <rawDir>/_pool/img-NNNN.<ext>.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import phash from 'sharp-phash';
import { IMAGE_EXTS } from './scrape.js';

/**
 * Hamming distance between two 64-bit phash strings (binary string output of sharp-phash).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function hamming(a, b) {
	let d = 0;
	const len = Math.min(a.length, b.length);
	for (let i = 0; i < len; i++) if (a[i] !== b[i]) d++;
	return d + Math.abs(a.length - b.length);
}

/**
 * Walk a directory recursively yielding image file paths.
 * @param {string} root
 * @returns {AsyncGenerator<string>}
 */
async function* walkImages(root) {
	let entries;
	try {
		entries = await fs.readdir(root, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		const full = path.join(root, e.name);
		if (e.isDirectory()) {
			yield* walkImages(full);
		} else if (e.isFile() && IMAGE_EXTS.has(path.extname(e.name).toLowerCase())) {
			yield full;
		}
	}
}

/**
 * @typedef {Object} PostprocessOptions
 * @property {string} rawDir          Where scrapers wrote per-source folders
 * @property {string} poolDir         Where survivors are copied (e.g. <rawDir>/_pool)
 * @property {number} minDim          Reject if min(width, height) < minDim
 * @property {number} [phashDistance] Hamming threshold for dedup (default 5)
 * @property {boolean} [verbose]
 */

/**
 * @typedef {Object} PostprocessResult
 * @property {string} poolDir
 * @property {number} kept
 * @property {number} tooSmall
 * @property {number} duplicates
 * @property {number} unreadable
 * @property {string[]} files       Absolute paths of survivors
 */

/**
 * Run dedup + min-dim filter. Returns the surviving file paths.
 * @param {PostprocessOptions} opts
 * @returns {Promise<PostprocessResult>}
 */
export async function dedupAndFilter(opts) {
	await fs.mkdir(opts.poolDir, { recursive: true });

	const phashDistance = opts.phashDistance ?? 5;
	/** @type {string[]} */
	const seenHashes = [];
	let kept = 0, tooSmall = 0, duplicates = 0, unreadable = 0;
	/** @type {string[]} */
	const survivors = [];

	let counter = 1;

	for await (const src of walkImages(opts.rawDir)) {
		// Skip the pool dir itself
		if (src.startsWith(opts.poolDir)) continue;

		let buf;
		try {
			buf = await fs.readFile(src);
		} catch {
			unreadable++;
			continue;
		}

		let meta;
		try {
			meta = await sharp(buf).metadata();
		} catch {
			unreadable++;
			continue;
		}

		const w = meta.width ?? 0;
		const h = meta.height ?? 0;
		if (Math.min(w, h) < opts.minDim) {
			tooSmall++;
			continue;
		}

		let hash;
		try {
			hash = await phash(buf);
		} catch {
			unreadable++;
			continue;
		}

		let isDup = false;
		for (const prev of seenHashes) {
			if (hamming(hash, prev) <= phashDistance) {
				isDup = true;
				break;
			}
		}
		if (isDup) {
			duplicates++;
			continue;
		}
		seenHashes.push(hash);

		// Copy to pool with sequential name
		const ext = path.extname(src).toLowerCase().replace('.jpeg', '.jpg');
		const dest = path.join(opts.poolDir, `img-${String(counter).padStart(5, '0')}${ext}`);
		await fs.copyFile(src, dest);
		survivors.push(dest);
		kept++;
		counter++;

		if (opts.verbose && kept % 50 === 0) {
			console.error(`[postprocess] kept ${kept} so far...`);
		}
	}

	return { poolDir: opts.poolDir, kept, tooSmall, duplicates, unreadable, files: survivors };
}

export { hamming };
