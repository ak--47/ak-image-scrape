#!/usr/bin/env node
/**
 * ak-image-scrape CLI
 *
 * Usage:
 *   ak-image-scrape "<query>" [options]
 *
 * Examples:
 *   ak-image-scrape "studio ghibli totoro" --per-query 20 --out ./totoro
 *   ak-image-scrape "fantastic four 90s" --curate --out ./ff
 *   ak-image-scrape "marvel comics" --curate --gcs-bucket gs://mybucket/art/
 */
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import fs from 'node:fs/promises';
import { run, ALL_SOURCES } from './index.js';

const argv = yargs(hideBin(process.argv))
	.scriptName('ak-image-scrape')
	.usage('$0 <query> [options]\n\nMulti-source image scraper with optional AI curation and GCS upload.')
	.command('$0 <query>', 'scrape images for a search query', y => y
		.positional('query', { describe: 'Primary search query', type: 'string' }))
	.option('queries-file', {
		type: 'string',
		describe: 'Path to a newline-delimited file of additional queries (augments <query>)',
	})
	.option('out', {
		type: 'string',
		default: './scraped',
		describe: 'Output directory (final/, _raw/, _pool/, _logs/ written here)',
	})
	.option('per-query', {
		type: 'number',
		default: 100,
		describe: 'Images per query per source',
	})
	.option('min-dim', {
		type: 'number',
		default: 600,
		describe: 'Minimum width/height (pixels) for kept images',
	})
	.option('sources', {
		type: 'string',
		default: ALL_SOURCES.join(','),
		describe: `Comma-separated subset of [${ALL_SOURCES.join(', ')}]`,
	})
	.option('prefix', {
		type: 'string',
		default: 'img',
		describe: 'Output filename prefix (e.g. --prefix ff → ff-0001.png)',
	})
	.option('concurrency', {
		type: 'number',
		default: 5,
		describe: 'Max parallel scraper subprocesses',
	})
	.option('curate', {
		type: 'boolean',
		default: false,
		describe: 'Enable AI curation pass via Gemini Vision (Vertex AI)',
	})
	.option('curate-model', {
		type: 'string',
		default: 'gemini-3.1-flash-lite-preview',
		describe: 'Gemini model id for curation',
	})
	.option('curate-prompt-file', {
		type: 'string',
		describe: 'Path to custom curation prompt (markdown/text). Replaces built-in template.',
	})
	.option('curate-concurrency', {
		type: 'number',
		default: 8,
		describe: 'Parallel Gemini classification requests',
	})
	.option('vertex-project', {
		type: 'string',
		describe: 'Vertex AI GCP project (default: $GOOGLE_CLOUD_PROJECT)',
	})
	.option('vertex-region', {
		type: 'string',
		describe: 'Vertex AI region (default: $CLOUD_ML_REGION or us-central1)',
	})
	.option('gcs-bucket', {
		type: 'string',
		describe: 'GCS upload destination, e.g. gs://my-bucket/path/. Skipped if absent.',
	})
	.option('gcs-concurrency', {
		type: 'number',
		default: 50,
		describe: 'Parallel GCS upload concurrency',
	})
	.option('resume', {
		type: 'boolean',
		default: true,
		describe: 'Re-use cached curation decisions for partial runs',
	})
	.option('dry-run', {
		type: 'boolean',
		default: false,
		describe: 'Plan only — no scrape, curate, or upload',
	})
	.option('verbose', {
		type: 'boolean',
		alias: 'v',
		default: false,
		describe: 'Verbose logging',
	})
	.example('$0 "studio ghibli totoro" --per-query 20', 'Scrape only')
	.example('$0 "fantastic four 90s" --curate --prefix ff', 'Scrape + AI curation')
	.example('$0 "marvel comics" --curate --gcs-bucket gs://my-bucket/art/', 'Full pipeline + upload')
	.help()
	.strict()
	.parseSync();

async function main() {
	const queries = [/** @type {string} */ (argv.query)];
	if (argv['queries-file']) {
		const content = await fs.readFile(/** @type {string} */ (argv['queries-file']), 'utf-8');
		const extra = content.split('\n').map(s => s.trim()).filter(Boolean);
		queries.push(...extra);
	}

	const sources = String(argv.sources).split(',').map(s => s.trim()).filter(Boolean);

	const result = await run({
		query: /** @type {string} */ (argv.query),
		queries,
		out: /** @type {string} */ (argv.out),
		perQuery: /** @type {number} */ (argv['per-query']),
		minDim: /** @type {number} */ (argv['min-dim']),
		sources,
		prefix: /** @type {string} */ (argv.prefix),
		concurrency: /** @type {number} */ (argv.concurrency),
		curate: /** @type {boolean} */ (argv.curate),
		curateModel: /** @type {string} */ (argv['curate-model']),
		curatePromptFile: /** @type {string|undefined} */ (argv['curate-prompt-file']),
		curateConcurrency: /** @type {number} */ (argv['curate-concurrency']),
		vertexProject: /** @type {string|undefined} */ (argv['vertex-project']),
		vertexRegion: /** @type {string|undefined} */ (argv['vertex-region']),
		gcsBucket: /** @type {string|undefined} */ (argv['gcs-bucket']),
		gcsConcurrency: /** @type {number} */ (argv['gcs-concurrency']),
		resume: /** @type {boolean} */ (argv.resume),
		verbose: /** @type {boolean} */ (argv.verbose),
		dryRun: /** @type {boolean} */ (argv['dry-run']),
	});

	console.log(`\n✅ Done. ${result.count} PNGs in ${result.outDir}`);
}

main().catch(err => {
	console.error(`\n❌ ${err instanceof Error ? err.message : err}`);
	if (process.env.DEBUG) console.error(err);
	process.exit(1);
});
