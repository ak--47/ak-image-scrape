import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { dedupAndFilter, hamming } from '../../lib/postprocess.js';

/**
 * Generate a synthetic PNG of given width × height filled with a flat color.
 * @param {string} dest
 * @param {number} w
 * @param {number} h
 * @param {{r: number, g: number, b: number}} color
 */
async function writeFlatPng(dest, w, h, color) {
	await sharp({
		create: {
			width: w,
			height: h,
			channels: 3,
			background: color,
		},
	}).png().toFile(dest);
}

describe('hamming', () => {
	it('returns 0 for identical strings', () => {
		expect(hamming('1010', '1010')).toBe(0);
	});
	it('counts character diffs', () => {
		expect(hamming('1010', '1100')).toBe(2);
	});
	it('penalizes length mismatch', () => {
		expect(hamming('111', '11111')).toBe(2);
	});
});

describe('dedupAndFilter', () => {
	let tmp;
	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-pp-'));
	});
	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
	});

	it('drops images smaller than minDim', async () => {
		const rawDir = path.join(tmp, 'raw');
		const srcDir = path.join(rawDir, 'bing', 'q1');
		await fs.mkdir(srcDir, { recursive: true });
		await writeFlatPng(path.join(srcDir, 'small.png'), 100, 100, { r: 10, g: 20, b: 30 });
		await writeFlatPng(path.join(srcDir, 'big.png'), 800, 800, { r: 40, g: 50, b: 60 });

		const result = await dedupAndFilter({
			rawDir,
			poolDir: path.join(rawDir, '_pool'),
			minDim: 600,
		});

		expect(result.kept).toBe(1);
		expect(result.tooSmall).toBe(1);
		expect(result.duplicates).toBe(0);
	});

	it('drops near-duplicates by phash', async () => {
		const rawDir = path.join(tmp, 'raw');
		const srcDir = path.join(rawDir, 'bing', 'q1');
		await fs.mkdir(srcDir, { recursive: true });
		// Two visually identical images
		await writeFlatPng(path.join(srcDir, 'a.png'), 800, 800, { r: 100, g: 100, b: 100 });
		await writeFlatPng(path.join(srcDir, 'b.png'), 800, 800, { r: 100, g: 100, b: 100 });
		// One distinct image
		await writeFlatPng(path.join(srcDir, 'c.png'), 800, 800, { r: 200, g: 0, b: 50 });

		const result = await dedupAndFilter({
			rawDir,
			poolDir: path.join(rawDir, '_pool'),
			minDim: 600,
		});

		expect(result.kept).toBe(2);
		expect(result.duplicates).toBe(1);
	});

	it('walks nested per-source dirs and copies survivors with sequential names', async () => {
		const rawDir = path.join(tmp, 'raw');
		const dirs = [
			path.join(rawDir, 'bing', 'q1'),
			path.join(rawDir, 'ddgs', 'q2'),
		];
		for (const d of dirs) await fs.mkdir(d, { recursive: true });
		await writeFlatPng(path.join(dirs[0], 'a.png'), 800, 800, { r: 10, g: 0, b: 0 });
		await writeFlatPng(path.join(dirs[1], 'b.png'), 800, 800, { r: 0, g: 200, b: 0 });

		const poolDir = path.join(rawDir, '_pool');
		const result = await dedupAndFilter({ rawDir, poolDir, minDim: 600 });

		expect(result.kept).toBe(2);
		const pool = await fs.readdir(poolDir);
		expect(pool.sort()).toEqual(['img-00001.png', 'img-00002.png']);
	});

	it('skips unreadable files', async () => {
		const rawDir = path.join(tmp, 'raw');
		const srcDir = path.join(rawDir, 'bing', 'q1');
		await fs.mkdir(srcDir, { recursive: true });
		await fs.writeFile(path.join(srcDir, 'broken.png'), 'not a real png');

		const result = await dedupAndFilter({
			rawDir,
			poolDir: path.join(rawDir, '_pool'),
			minDim: 600,
		});
		expect(result.unreadable).toBe(1);
		expect(result.kept).toBe(0);
	});

	it('handles missing rawDir gracefully', async () => {
		const result = await dedupAndFilter({
			rawDir: path.join(tmp, 'nonexistent'),
			poolDir: path.join(tmp, 'pool'),
			minDim: 600,
		});
		expect(result.kept).toBe(0);
	});
});
