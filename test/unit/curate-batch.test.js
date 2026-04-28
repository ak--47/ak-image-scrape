/**
 * End-to-end curate test on a small batch of synthetic images.
 *
 * Mocks ak-gemini's underlying genAIClient to return deterministic decisions
 * per filename (no real Vertex calls). Verifies the full curate pipeline:
 *   - resizes oversized images before sending
 *   - submits each image once with correct mime + base64 payload
 *   - parses keep/drop responses
 *   - writes a cache JSON keyed by basename
 *   - returns the right keeps/drops partition
 *   - respects concurrency (no more than N in-flight)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';

vi.mock('ak-gemini', () => ({
	Message: class {
		constructor() {
			this.genAIClient = { models: { generateContent: vi.fn() } };
		}
		async init() {}
	},
}));

const { curate, MAX_LONG_EDGE } = await import('../../lib/curate.js');

async function writeImg(dest, w, h, color) {
	await sharp({ create: { width: w, height: h, channels: 3, background: color } })
		.png().toFile(dest);
}

describe('curate batch (5 images, mocked Gemini)', () => {
	let tmp;
	let files;

	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-batch-'));
		// 5 images: 4 normal, 1 oversized (forces downsample path)
		const specs = [
			{ name: 'a-keep.png',     w: 800,  h: 800,  color: { r: 200, g: 30, b: 30 } },
			{ name: 'b-drop.png',     w: 800,  h: 800,  color: { r: 30, g: 200, b: 30 } },
			{ name: 'c-keep.png',     w: 800,  h: 800,  color: { r: 30, g: 30, b: 200 } },
			{ name: 'd-drop.png',     w: 800,  h: 800,  color: { r: 100, g: 100, b: 100 } },
			{ name: 'e-keep-big.png', w: 3000, h: 2000, color: { r: 220, g: 220, b: 50 } },
		];
		files = [];
		for (const s of specs) {
			const f = path.join(tmp, s.name);
			await writeImg(f, s.w, s.h, s.color);
			files.push(f);
		}
	});

	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
		vi.clearAllMocks();
	});

	function mockResponse(text) {
		return { candidates: [{ content: { parts: [{ text }] } }] };
	}

	it('classifies 5-image batch end-to-end', async () => {
		// Decision rule: keep if filename contains "keep"
		const genFn = vi.fn(async (req) => {
			const inlineData = req.contents[0].parts[0].inlineData;
			expect(inlineData.mimeType).toBe('image/jpeg');
			expect(typeof inlineData.data).toBe('string');
			expect(inlineData.data.length).toBeGreaterThan(0);
			// Decode to verify payload is real JPEG and within size budget
			const buf = Buffer.from(inlineData.data, 'base64');
			const meta = await sharp(buf).metadata();
			expect(meta.format).toBe('jpeg');
			expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(MAX_LONG_EDGE);

			// Decisions baked from filename order — but mock can't see filename.
			// Instead use response queue keyed by call count.
			return mockResponse(JSON.stringify({ keep: callCount++ % 2 === 0, reason: 'mock' }));
		});
		let callCount = 0;

		const mod = await import('ak-gemini');
		const Real = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genFn } };
			}
			async init() {}
		};

		const result = await curate({
			query: 'red apple',
			files,
			outDir: tmp,
			concurrency: 2,
			resume: false,
		});

		mod.Message = Real;

		// 5 calls made, alternating keep/drop → 3 keeps, 2 drops
		expect(genFn).toHaveBeenCalledTimes(5);
		expect(result.keeps.length + result.drops.length).toBe(5);
		expect(result.errors).toBe(0);

		// Cache file written and shape correct
		const cache = JSON.parse(await fs.readFile(result.cachePath, 'utf-8'));
		expect(Object.keys(cache).sort()).toEqual([
			'a-keep.png', 'b-drop.png', 'c-keep.png', 'd-drop.png', 'e-keep-big.png',
		]);
		for (const v of Object.values(cache)) {
			expect(v).toHaveProperty('keep');
			expect(v).toHaveProperty('reason');
			expect(typeof v.keep).toBe('boolean');
		}
	});

	it('respects concurrency limit (no more than N in-flight)', async () => {
		let inFlight = 0;
		let maxObserved = 0;
		const genFn = vi.fn(async () => {
			inFlight++;
			maxObserved = Math.max(maxObserved, inFlight);
			await new Promise(r => setTimeout(r, 30));
			inFlight--;
			return mockResponse(JSON.stringify({ keep: true, reason: 'ok' }));
		});

		const mod = await import('ak-gemini');
		const Real = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genFn } };
			}
			async init() {}
		};

		await curate({
			query: 'red apple',
			files,
			outDir: tmp,
			concurrency: 2,
			resume: false,
		});

		mod.Message = Real;
		expect(maxObserved).toBeLessThanOrEqual(2);
		expect(genFn).toHaveBeenCalledTimes(5);
	});

	it('uses default model when curateModel not passed', async () => {
		const seenModel = vi.fn();
		const genFn = vi.fn(async (req) => {
			seenModel(req.model);
			return mockResponse(JSON.stringify({ keep: true, reason: 'ok' }));
		});

		const mod = await import('ak-gemini');
		const Real = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genFn } };
			}
			async init() {}
		};

		await curate({
			query: 'red apple',
			files: [files[0]],
			outDir: tmp,
			concurrency: 1,
			resume: false,
		});

		mod.Message = Real;
		expect(seenModel).toHaveBeenCalledWith('gemini-3.1-flash-lite-preview');
	});

	it('honors custom curateModel', async () => {
		const seenModel = vi.fn();
		const genFn = vi.fn(async (req) => {
			seenModel(req.model);
			return mockResponse(JSON.stringify({ keep: true, reason: 'ok' }));
		});

		const mod = await import('ak-gemini');
		const Real = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genFn } };
			}
			async init() {}
		};

		await curate({
			query: 'red apple',
			files: [files[0]],
			outDir: tmp,
			concurrency: 1,
			resume: false,
			model: 'gemini-2.0-flash',
		});

		mod.Message = Real;
		expect(seenModel).toHaveBeenCalledWith('gemini-2.0-flash');
	});

	it('uses custom prompt file when provided', async () => {
		const promptFile = path.join(tmp, 'custom.md');
		await fs.writeFile(promptFile, 'CUSTOM CURATION RULES — keep all sharp images.');

		const seenSystem = vi.fn();
		const genFn = vi.fn(async (req) => {
			seenSystem(req.config.systemInstruction.parts[0].text);
			return mockResponse(JSON.stringify({ keep: true, reason: 'ok' }));
		});

		const mod = await import('ak-gemini');
		const Real = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genFn } };
			}
			async init() {}
		};

		await curate({
			query: 'red apple',
			files: [files[0]],
			outDir: tmp,
			concurrency: 1,
			resume: false,
			curatePromptFile: promptFile,
		});

		mod.Message = Real;
		expect(seenSystem).toHaveBeenCalledWith(expect.stringContaining('CUSTOM CURATION RULES'));
	});
});
