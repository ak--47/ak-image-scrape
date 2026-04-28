/**
 * AI curation via ak-gemini (Vertex AI).
 *
 * For each candidate image, sends a vision multimodal request to a Gemini Flash model
 * with a built-in or user-supplied system prompt. Model returns structured JSON
 * { keep: bool, reason: string }. Survivors are returned as a list.
 *
 * Decisions cached to <outDir>/.curate-cache.json so partial runs can resume.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import pLimit from 'p-limit';
import { Message } from 'ak-gemini';

const DEFAULT_MODEL = 'gemini-3.1-flash-lite-preview';
const MAX_LONG_EDGE = 1400;
const SAVE_EVERY = 5;

const DEFAULT_PROMPT_TEMPLATE = `You are an image curator for a "{query}" reference collection.

KEEP if the image is clearly relevant to "{query}" and good quality:
- Sharp, clean, legible
- Centered subject matter that matches the topic
- High enough resolution to be useful as reference

DELETE if:
- Off-topic or only tangentially related
- Low quality (blurry, heavily watermarked, pixelated, badly cropped)
- Not actually depicting "{query}"
- Memes, text-only images, screenshots, advertisements

When in doubt on quality, DROP. The collection is better with fewer high-quality images than more mediocre ones.`;

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		keep: { type: 'boolean' },
		reason: { type: 'string' },
	},
	required: ['keep', 'reason'],
};

/**
 * Build the system prompt: either custom from file, or default template with {query} interpolated.
 * @param {{query: string, curatePromptFile?: string}} opts
 * @returns {Promise<string>}
 */
async function buildPrompt(opts) {
	if (opts.curatePromptFile) {
		return await fs.readFile(opts.curatePromptFile, 'utf-8');
	}
	return DEFAULT_PROMPT_TEMPLATE.replaceAll('{query}', opts.query);
}

/**
 * Resize image to <= MAX_LONG_EDGE, return base64 JPEG.
 * @param {string} imgPath
 * @returns {Promise<string>}
 */
async function imageToBase64Jpeg(imgPath) {
	const meta = await sharp(imgPath).metadata();
	const w = meta.width ?? 0;
	const h = meta.height ?? 0;
	const long = Math.max(w, h);
	const scale = long > MAX_LONG_EDGE ? MAX_LONG_EDGE / long : 1;

	let pipeline = sharp(imgPath).rotate(); // honor EXIF orientation
	if (scale < 1) {
		pipeline = pipeline.resize({ width: Math.round(w * scale), height: Math.round(h * scale) });
	}
	const buf = await pipeline.jpeg({ quality: 85 }).toBuffer();
	return buf.toString('base64');
}

/**
 * Classify a single image. Returns { keep, reason } or { error }.
 * @param {object} client  Gemini client (Message instance)
 * @param {string} model
 * @param {string} systemPrompt
 * @param {string} imgPath
 * @returns {Promise<{keep?: boolean, reason?: string, error?: string}>}
 */
async function classifyOne(client, model, systemPrompt, imgPath) {
	try {
		const b64 = await imageToBase64Jpeg(imgPath);
		const resp = await client.genAIClient.models.generateContent({
			model,
			contents: [{
				role: 'user',
				parts: [
					{ inlineData: { mimeType: 'image/jpeg', data: b64 } },
					{ text: 'Classify this image. Respond with the JSON schema: {keep: bool, reason: string}.' },
				],
			}],
			config: {
				systemInstruction: { parts: [{ text: systemPrompt }] },
				responseMimeType: 'application/json',
				responseSchema: RESPONSE_SCHEMA,
				thinkingConfig: { thinkingBudget: 0 },
			},
		});

		const text = resp?.candidates?.[0]?.content?.parts?.[0]?.text;
		if (!text) return { error: 'no text in response' };
		const parsed = JSON.parse(text);
		if (typeof parsed.keep !== 'boolean') return { error: 'malformed response' };
		return { keep: parsed.keep, reason: String(parsed.reason ?? '') };
	} catch (e) {
		return { error: e instanceof Error ? e.message : String(e) };
	}
}

/**
 * @typedef {Object} CurateOptions
 * @property {string} query              Primary search query (used in default prompt)
 * @property {string[]} files            Candidate file paths (output of postprocess)
 * @property {string} outDir             For decisions cache
 * @property {string} [curatePromptFile] Path to custom prompt file
 * @property {string} [model]            Default 'gemini-3.1-flash-lite-preview'
 * @property {number} [concurrency]      Default 8
 * @property {string} [vertexProject]    Default $GOOGLE_CLOUD_PROJECT
 * @property {string} [vertexRegion]     Default $CLOUD_ML_REGION or 'us-central1'
 * @property {boolean} [resume]          Skip already-classified files (default true)
 * @property {boolean} [verbose]
 */

/**
 * @typedef {Object} CurateResult
 * @property {string[]} keeps           Files where model said keep=true
 * @property {string[]} drops
 * @property {number} errors
 * @property {string} cachePath
 */

/**
 * Curate a list of images via Gemini Vision. Returns the kept files.
 * @param {CurateOptions} opts
 * @returns {Promise<CurateResult>}
 */
export async function curate(opts) {
	const model = opts.model ?? DEFAULT_MODEL;
	const concurrency = opts.concurrency ?? 8;
	const resume = opts.resume ?? true;
	const cachePath = path.join(opts.outDir, '.curate-cache.json');

	/** @type {Record<string, {keep?: boolean, reason?: string, error?: string}>} */
	let decisions = {};
	if (resume) {
		try {
			const raw = await fs.readFile(cachePath, 'utf-8');
			decisions = JSON.parse(raw);
			if (opts.verbose) console.error(`[curate] resuming with ${Object.keys(decisions).length} prior decisions`);
		} catch { /* no cache yet */ }
	}

	const systemPrompt = await buildPrompt({ query: opts.query, curatePromptFile: opts.curatePromptFile });

	const client = new Message({
		modelName: model,
		vertexai: true,
		project: opts.vertexProject || process.env.GOOGLE_CLOUD_PROJECT || process.env.ANTHROPIC_VERTEX_PROJECT_ID,
		location: opts.vertexRegion || process.env.CLOUD_ML_REGION || 'us-central1',
		systemPrompt,
		logLevel: 'none',
	});
	await client.init();

	const todo = opts.files.filter(f => !(path.basename(f) in decisions));
	console.error(`[curate] ${opts.files.length} candidates, ${todo.length} new (model=${model})`);

	const limit = pLimit(concurrency);
	let done = 0;

	const tasks = todo.map(f => limit(async () => {
		const result = await classifyOne(client, model, systemPrompt, f);
		decisions[path.basename(f)] = result;
		done++;
		if (result.error) {
			console.error(`[curate] [${done}/${todo.length}] ${path.basename(f)} ERROR: ${result.error.slice(0, 80)}`);
		} else {
			const tag = result.keep ? 'KEEP' : 'DROP';
			console.error(`[curate] [${done}/${todo.length}] ${path.basename(f)} ${tag}: ${(result.reason || '').slice(0, 80)}`);
		}
		if (done % SAVE_EVERY === 0) {
			await fs.writeFile(cachePath, JSON.stringify(decisions, null, 2));
		}
	}));

	await Promise.all(tasks);
	await fs.writeFile(cachePath, JSON.stringify(decisions, null, 2));

	const keeps = opts.files.filter(f => decisions[path.basename(f)]?.keep === true);
	const drops = opts.files.filter(f => decisions[path.basename(f)]?.keep === false);
	const errors = opts.files.filter(f => decisions[path.basename(f)]?.error).length;

	console.error(`[curate] done: keep=${keeps.length}  drop=${drops.length}  error=${errors}`);
	return { keeps, drops, errors, cachePath };
}

export { DEFAULT_PROMPT_TEMPLATE, DEFAULT_MODEL, MAX_LONG_EDGE, RESPONSE_SCHEMA, buildPrompt, imageToBase64Jpeg };
