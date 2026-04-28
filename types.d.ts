/**
 * Type declarations for ak-image-scrape.
 * (Hand-written ambient types — JSDoc in source remains the source of truth.)
 */

export interface RunOptions {
	/** Primary search query (used for default curation prompt). */
	query: string;
	/** Additional queries; defaults to [query]. */
	queries?: string[];
	/** Output dir (default './scraped'). */
	out?: string;
	/** Images per query per source (default 100). */
	perQuery?: number;
	/** Minimum width/height in pixels (default 600). */
	minDim?: number;
	/** Subset of ALL_SOURCES (default all). */
	sources?: string[];
	/** Output filename prefix (default 'img'). */
	prefix?: string;
	/** Parallel scraper subprocesses (default 5). */
	concurrency?: number;
	/** Enable AI curation. */
	curate?: boolean;
	/** Gemini model id (default 'gemini-3.1-flash-lite-preview'). */
	curateModel?: string;
	/** Path to custom curation prompt file. */
	curatePromptFile?: string;
	/** Parallel Gemini classifications (default 8). */
	curateConcurrency?: number;
	/** Vertex AI project (default $GOOGLE_CLOUD_PROJECT). */
	vertexProject?: string;
	/** Vertex AI region (default $CLOUD_ML_REGION or 'us-central1'). */
	vertexRegion?: string;
	/** GCS upload destination (gs://...). Skipped if absent. */
	gcsBucket?: string;
	/** Parallel GCS uploads (default 50). */
	gcsConcurrency?: number;
	/** Re-use cached curation decisions (default true). */
	resume?: boolean;
	/** Verbose logging. */
	verbose?: boolean;
	/** Plan only — no scrape, curate, or upload. */
	dryRun?: boolean;
}

export interface RunResult {
	/** Local final output directory. */
	outDir: string;
	/** Number of PNGs in final output. */
	count: number;
	/** Per-stage stats. */
	stages: Record<string, unknown>;
}

export interface SourceConfig {
	script: string;
	extraArgs: string[];
	outDirName: string;
}

/** Run the full scrape → [curate] → normalize → [upload] pipeline. */
export function run(opts: RunOptions): Promise<RunResult>;

/** All registered source names. */
export const ALL_SOURCES: string[];

/** Source registry — see lib/scrape.js. */
export const SOURCES: Record<string, SourceConfig>;
