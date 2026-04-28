import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { normalizePngs } from '../../lib/normalize.js';

async function writeImg(dest, format, color) {
	await sharp({ create: { width: 100, height: 100, channels: 3, background: color } })
		[format]()
		.toFile(dest);
}

describe('normalizePngs', () => {
	let tmp;
	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-norm-'));
	});
	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
	});

	it('re-encodes mixed formats to PNG with sequential names', async () => {
		const srcDir = path.join(tmp, 'src');
		const outDir = path.join(tmp, 'out');
		await fs.mkdir(srcDir, { recursive: true });
		await writeImg(path.join(srcDir, 'b.jpg'), 'jpeg', { r: 0, g: 200, b: 0 });
		await writeImg(path.join(srcDir, 'a.webp'), 'webp', { r: 200, g: 0, b: 0 });
		await writeImg(path.join(srcDir, 'c.png'), 'png', { r: 0, g: 0, b: 200 });

		const result = await normalizePngs({
			files: [
				path.join(srcDir, 'b.jpg'),
				path.join(srcDir, 'a.webp'),
				path.join(srcDir, 'c.png'),
			],
			outDir,
			prefix: 'img',
		});

		expect(result.count).toBe(3);
		expect(result.errors).toBe(0);
		const written = await fs.readdir(outDir);
		// Lexicographic sort means a.webp → 0001, b.jpg → 0002, c.png → 0003
		expect(written.sort()).toEqual(['img-0001.png', 'img-0002.png', 'img-0003.png']);

		// Confirm output is real PNG
		const meta = await sharp(path.join(outDir, 'img-0001.png')).metadata();
		expect(meta.format).toBe('png');
	});

	it('uses custom prefix', async () => {
		const srcDir = path.join(tmp, 'src');
		const outDir = path.join(tmp, 'out');
		await fs.mkdir(srcDir, { recursive: true });
		await writeImg(path.join(srcDir, 'x.png'), 'png', { r: 1, g: 2, b: 3 });

		const result = await normalizePngs({
			files: [path.join(srcDir, 'x.png')],
			outDir,
			prefix: 'ff',
		});

		expect(result.count).toBe(1);
		const written = await fs.readdir(outDir);
		expect(written).toEqual(['ff-0001.png']);
	});

	it('counts errors but continues on bad inputs', async () => {
		const srcDir = path.join(tmp, 'src');
		const outDir = path.join(tmp, 'out');
		await fs.mkdir(srcDir, { recursive: true });
		await writeImg(path.join(srcDir, 'good.png'), 'png', { r: 1, g: 2, b: 3 });
		await fs.writeFile(path.join(srcDir, 'bad.png'), 'not real');

		const result = await normalizePngs({
			files: [path.join(srcDir, 'bad.png'), path.join(srcDir, 'good.png')],
			outDir,
			prefix: 'img',
		});

		expect(result.count).toBe(1);
		expect(result.errors).toBe(1);
	});

	it('zero-pads to configurable width', async () => {
		const srcDir = path.join(tmp, 'src');
		const outDir = path.join(tmp, 'out');
		await fs.mkdir(srcDir, { recursive: true });
		await writeImg(path.join(srcDir, 'a.png'), 'png', { r: 1, g: 2, b: 3 });

		const result = await normalizePngs({
			files: [path.join(srcDir, 'a.png')],
			outDir,
			prefix: 'img',
			pad: 6,
		});
		expect(result.count).toBe(1);
		expect((await fs.readdir(outDir))[0]).toBe('img-000001.png');
	});
});
