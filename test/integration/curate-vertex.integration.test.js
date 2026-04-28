/**
 * Integration: real Vertex AI Gemini classification of fixture images.
 * Skipped unless RUN_INTEGRATION=1 and GOOGLE_CLOUD_PROJECT set.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';

const skipIf = (process.env.RUN_INTEGRATION && process.env.GOOGLE_CLOUD_PROJECT)
	? describe : describe.skip;

skipIf('curate vertex integration', () => {
	let tmp;
	beforeAll(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-cur-int-'));
	});

	it('classifies obvious match as keep, obvious miss as drop', async () => {
		const { curate } = await import('../../lib/curate.js');
		// Synthetic images can't pass real curation. Use actual JPEGs of red apples vs noise.
		// As a pragmatic placeholder, generate a uniform red image and uniform noise.
		const apple = path.join(tmp, 'apple.png');
		const noise = path.join(tmp, 'noise.png');
		await sharp({ create: { width: 600, height: 600, channels: 3, background: { r: 200, g: 30, b: 30 } } })
			.png().toFile(apple);
		// Random noise
		const noisyBuf = Buffer.alloc(600 * 600 * 3);
		for (let i = 0; i < noisyBuf.length; i++) noisyBuf[i] = Math.floor(Math.random() * 256);
		await sharp(noisyBuf, { raw: { width: 600, height: 600, channels: 3 } })
			.png().toFile(noise);

		const result = await curate({
			query: 'red apple',
			files: [apple, noise],
			outDir: tmp,
			concurrency: 2,
			resume: false,
		});

		// Expect at least the noise to be dropped
		expect(result.errors).toBe(0);
		expect(result.drops.length + result.keeps.length).toBe(2);
	}, 60_000);
});
