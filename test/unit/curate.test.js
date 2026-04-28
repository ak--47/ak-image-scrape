import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';

// Mock ak-gemini Message class
vi.mock('ak-gemini', () => ({
	Message: class {
		constructor(opts) {
			this.opts = opts;
			this.genAIClient = { models: { generateContent: vi.fn() } };
		}
		async init() {}
	},
}));

const { curate, buildPrompt, imageToBase64Jpeg, DEFAULT_PROMPT_TEMPLATE, MAX_LONG_EDGE } =
	await import('../../lib/curate.js');

async function writeImg(dest, w, h, color) {
	await sharp({ create: { width: w, height: h, channels: 3, background: color } })
		.png().toFile(dest);
}

describe('buildPrompt', () => {
	it('interpolates {query} into default template', async () => {
		const p = await buildPrompt({ query: 'totoro' });
		expect(p).toContain('"totoro"');
		expect(p).not.toContain('{query}');
	});

	it('reads custom prompt file verbatim, ignores query', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-cur-'));
		const promptFile = path.join(tmp, 'p.md');
		await fs.writeFile(promptFile, 'CUSTOM PROMPT WITH {query} NOT INTERPOLATED');
		const p = await buildPrompt({ query: 'totoro', curatePromptFile: promptFile });
		expect(p).toContain('{query}');
		await fs.rm(tmp, { recursive: true, force: true });
	});
});

describe('imageToBase64Jpeg', () => {
	let tmp;
	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-cur-'));
	});
	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
	});

	it('downsamples images larger than MAX_LONG_EDGE', async () => {
		const big = path.join(tmp, 'big.png');
		await writeImg(big, 3000, 1500, { r: 50, g: 50, b: 50 });
		const b64 = await imageToBase64Jpeg(big);
		const buf = Buffer.from(b64, 'base64');
		const meta = await sharp(buf).metadata();
		expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(MAX_LONG_EDGE);
	});

	it('keeps small images at original dim', async () => {
		const small = path.join(tmp, 'small.png');
		await writeImg(small, 800, 600, { r: 10, g: 20, b: 30 });
		const b64 = await imageToBase64Jpeg(small);
		const meta = await sharp(Buffer.from(b64, 'base64')).metadata();
		expect(meta.width).toBe(800);
		expect(meta.height).toBe(600);
	});
});

describe('curate', () => {
	let tmp, files;

	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'akimg-cur-'));
		files = [];
		for (let i = 0; i < 3; i++) {
			const f = path.join(tmp, `img-${i}.png`);
			await writeImg(f, 800, 600, { r: i * 50, g: 0, b: 0 });
			files.push(f);
		}
	});
	afterEach(async () => {
		await fs.rm(tmp, { recursive: true, force: true });
		vi.clearAllMocks();
	});

	function fakeResponse(keep, reason) {
		return {
			candidates: [{ content: { parts: [{ text: JSON.stringify({ keep, reason }) }] }}],
		};
	}

	it('classifies all files and partitions keeps/drops', async () => {
		const { Message } = await import('ak-gemini');
		const origGen = Message.prototype.constructor;
		// Patch the per-instance method via prototype isn't possible cleanly — patch after curate spawns it
		const genSpy = vi.fn()
			.mockResolvedValueOnce(fakeResponse(true, 'good'))
			.mockResolvedValueOnce(fakeResponse(false, 'off-topic'))
			.mockResolvedValueOnce(fakeResponse(true, 'fine'));

		// Override the Message constructor's genAIClient for this test
		const orig = Message.prototype;
		const mockClient = {
			genAIClient: { models: { generateContent: genSpy } },
			init: async () => {},
			opts: {},
		};
		// Hack: replace Message constructor temporarily
		const mod = await import('ak-gemini');
		const RealMessage = mod.Message;
		mod.Message = class { constructor(){ Object.assign(this, mockClient); } async init(){} };

		const result = await curate({
			query: 'totoro',
			files,
			outDir: tmp,
			concurrency: 1,
		});

		mod.Message = RealMessage;

		expect(result.keeps.length).toBe(2);
		expect(result.drops.length).toBe(1);
		expect(result.errors).toBe(0);
		expect(genSpy).toHaveBeenCalledTimes(3);

		// Cache file written
		const cache = JSON.parse(await fs.readFile(result.cachePath, 'utf-8'));
		expect(Object.keys(cache).length).toBe(3);
	});

	it('resumes from cache, skipping prior decisions', async () => {
		// Pre-seed cache with one decision
		const cachePath = path.join(tmp, '.curate-cache.json');
		await fs.writeFile(cachePath, JSON.stringify({
			[path.basename(files[0])]: { keep: true, reason: 'cached' },
		}));

		const genSpy = vi.fn()
			.mockResolvedValueOnce(fakeResponse(false, 'no'))
			.mockResolvedValueOnce(fakeResponse(true, 'yes'));

		const mod = await import('ak-gemini');
		const RealMessage = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genSpy } };
			}
			async init() {}
		};

		const result = await curate({
			query: 'totoro',
			files,
			outDir: tmp,
			concurrency: 1,
			resume: true,
		});

		mod.Message = RealMessage;

		// Only 2 new classifications
		expect(genSpy).toHaveBeenCalledTimes(2);
		expect(result.keeps.length).toBe(2); // 1 cached + 1 new keep
	});

	it('records errors but does not throw', async () => {
		const genSpy = vi.fn().mockRejectedValue(new Error('vertex down'));

		const mod = await import('ak-gemini');
		const RealMessage = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genSpy } };
			}
			async init() {}
		};

		const result = await curate({
			query: 'totoro',
			files: [files[0]],
			outDir: tmp,
			concurrency: 1,
			resume: false,
		});

		mod.Message = RealMessage;

		expect(result.errors).toBe(1);
		expect(result.keeps.length).toBe(0);
		expect(result.drops.length).toBe(0);
	});

	it('handles malformed JSON response as error', async () => {
		const malformed = {
			candidates: [{ content: { parts: [{ text: 'not json' }] } }],
		};
		const genSpy = vi.fn().mockResolvedValue(malformed);

		const mod = await import('ak-gemini');
		const RealMessage = mod.Message;
		mod.Message = class {
			constructor() {
				this.genAIClient = { models: { generateContent: genSpy } };
			}
			async init() {}
		};

		const result = await curate({
			query: 'totoro',
			files: [files[0]],
			outDir: tmp,
			concurrency: 1,
			resume: false,
		});

		mod.Message = RealMessage;
		expect(result.errors).toBe(1);
	});
});

describe('DEFAULT_PROMPT_TEMPLATE', () => {
	it('includes {query} placeholder', () => {
		expect(DEFAULT_PROMPT_TEMPLATE).toContain('{query}');
	});
});
