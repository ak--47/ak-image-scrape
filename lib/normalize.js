/**
 * PNG re-encode + sequential rename.
 *
 * Reads input image files (any sharp-supported format), re-encodes as PNG,
 * writes to <outDir>/<prefix>-NNNN.png in lexicographic input order.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import pLimit from 'p-limit';

/**
 * @typedef {Object} NormalizeOptions
 * @property {string[]} files          Input image paths
 * @property {string} outDir           Output directory
 * @property {string} [prefix]         Filename prefix, default 'img'
 * @property {number} [concurrency]    Parallel sharp encodes, default 8
 * @property {number} [pad]            Zero-pad width for sequence, default 4
 * @property {boolean} [verbose]
 */

/**
 * @typedef {Object} NormalizeResult
 * @property {string} outDir
 * @property {number} count
 * @property {string[]} files          Output PNG paths
 * @property {number} errors
 */

/**
 * @param {NormalizeOptions} opts
 * @returns {Promise<NormalizeResult>}
 */
export async function normalizePngs(opts) {
	const prefix = opts.prefix ?? 'img';
	const concurrency = opts.concurrency ?? 8;
	const pad = opts.pad ?? 4;

	await fs.mkdir(opts.outDir, { recursive: true });

	const sorted = [...opts.files].sort();
	const limit = pLimit(concurrency);
	let errors = 0;
	/** @type {string[]} */
	const outFiles = new Array(sorted.length);

	const tasks = sorted.map((src, idx) => limit(async () => {
		const outName = `${prefix}-${String(idx + 1).padStart(pad, '0')}.png`;
		const outPath = path.join(opts.outDir, outName);
		try {
			await sharp(src).rotate().png({ compressionLevel: 9 }).toFile(outPath);
			outFiles[idx] = outPath;
			if (opts.verbose && (idx + 1) % 100 === 0) {
				console.error(`[normalize] ${idx + 1}/${sorted.length}`);
			}
		} catch (e) {
			errors++;
			console.error(`[normalize] ERROR ${path.basename(src)}: ${e instanceof Error ? e.message : e}`);
		}
	}));

	await Promise.all(tasks);
	const success = outFiles.filter(Boolean);
	return { outDir: opts.outDir, count: success.length, files: success, errors };
}
