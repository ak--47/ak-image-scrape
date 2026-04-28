# CLAUDE.md — ak-image-scrape

Project guide for Claude Code working in this repo.

## What this is

A reusable CLI/library that scrapes images for any topic from 5 search surfaces in parallel, optionally AI-curates them via Gemini Vision (Vertex AI), and optionally uploads to GCS. Born from an ad-hoc Fantastic Four 90s art scrape that produced 1808 curated images — generalized into a tool.

**Hybrid stack**: Node orchestrates, Python scrapers do the heavy lifting (icrawler, ddgs, gallery-dl, Selenium-Bing). Node owns curation + upload + image post-processing.

## Architecture

```
cli.js          → yargs entry
index.js        → run(opts) pipeline orchestrator
lib/
  python-env.js   → first-run venv bootstrap (hash-cached)
  scrape.js       → spawns Python subprocesses, one per source
  postprocess.js  → phash dedup + min-dim filter (sharp + sharp-phash)
  curate.js       → Gemini Vision via ak-gemini's underlying genAI client
  normalize.js    → PNG re-encode + sequential rename (sharp)
  gcs.js          → @google-cloud/storage parallel upload + p-retry
python/
  scrape_*.py     → standalone scraper scripts (CLI contract: --query --per-query --min-dim --out)
  scrape_TEMPLATE.py → starter for new sources
  requirements.txt
```

## Pipeline

```
ensurePythonVenv → scrapeAll → dedupAndFilter → [curate?] → normalizePngs → [uploadToGcs?]
```

Each stage writes to a sub-folder of `<out>/`:
- `_raw/<source>/<query-slug>/` — per-source raw downloads
- `_pool/img-NNNNN.<ext>` — survivors of dedup
- `final/<prefix>-NNNN.png` — normalized output (the result)
- `_logs/<source>.log` — per-source subprocess output

## Standard scraper CLI contract

Every Python scraper in `python/` accepts:

```
--query <s>      (repeatable)
--per-query <n>
--min-dim <n>    (advisory; final filter happens in lib/postprocess.js)
--out <dir>      (writes to <dir>/<source-name>/<query-slug>/0001.<ext>)
```

This is enforced by `lib/scrape.js` calling `buildArgs()` uniformly. Source-specific behavior goes in `extraArgs` (e.g., `--engine bing` for the icrawler script that handles both Bing and Baidu).

## Source registry

`lib/scrape.js` exports `SOURCES`:

```js
{ bing: { script: 'scrape_icrawler.py', extraArgs: ['--engine', 'bing'], outDirName: 'bing' }, ... }
```

Add a source = add an entry. See [docs/ADDING_SOURCES.md](docs/ADDING_SOURCES.md).

## Curation

Uses ak-gemini's `Message` class (with `vertexai: true`) only to manage auth/init — actual classification calls drop to `client.genAIClient.models.generateContent` because ak-gemini's `Message.send()` is text-only and we need multimodal `inlineData` parts.

Default model: `gemini-3.1-flash-lite-preview` (cheap + fast for keep/drop).

Decisions persist to `<outDir>/.curate-cache.json` after every 5 results, keyed by basename. `--resume` (default true) re-uses prior decisions on partial runs.

Images downsampled to 1400px long-edge before sending (avoids per-request size limits).

Structured output via Gemini's `responseSchema`:
```js
{ type: 'object', properties: { keep: { type: 'boolean' }, reason: { type: 'string' } }, required: ['keep', 'reason'] }
```

## Development

```sh
npm install
npm test                   # unit tests, fast
npm run test:integration   # real network + Vertex (gated by RUN_INTEGRATION=1)
npm run typecheck          # JSDoc type-check via tsc
npm link                   # local install: ak-image-scrape becomes available globally
```

## Key dependencies

- `ak-gemini` — Vertex AI Gemini wrapper (only used for auth/init)
- `sharp` — image read/encode/resize
- `sharp-phash` — perceptual hashing for dedup
- `@google-cloud/storage` — GCS uploads
- `p-limit` — bounded concurrency
- `p-retry` — exponential backoff for GCS 5xx
- `yargs` — CLI parsing

## Why hybrid Node + Python

Best image-search libraries are Python (icrawler, ddgs, gallery-dl). The Selenium-Bing scraper requires browser automation. Node owns the user-facing CLI, image processing (sharp is faster than Pillow for our use case), and Vertex/GCS clients. Python lives behind subprocess walls — no FFI, no shared memory, just argparse → exit code.

## Gotchas

- **Python venv lives in the user cache dir** (`~/.cache/ak-image-scrape/venv/` by default; override via `AK_IMAGE_SCRAPE_VENV` or `XDG_CACHE_HOME`). NOT in the package dir — that's read-only on global installs / npx. Marker file is `.installed-<sha-of-requirements>`. Bumping `requirements.txt` triggers re-install.
- **Selenium DOM rot** — Bing's image grid markup changes; if `jjlimm` returns 0 results, check `_logs/jjlimm.log` and update the selectors in `python/scrape_jjlimm.py`.
- **`sharp-phash` returns binary strings** (e.g. `'1010...'`), not numeric hashes. `hamming()` in postprocess.js handles them.
- **Curation cache key is `path.basename()`** — moving files between runs invalidates the cache for that file.

## Skill alternative

A claude-code skill is shipped under `.claude/skills/scrape-images/`. Lets users say "scrape me 1000 totoro images and upload them to gs://..." in conversation; the skill resolves the prompt to flags and runs the CLI.

## Related repos / patterns

- `~/code/ak-fetch/` — yargs structure + ESM + JSDoc typecheck pattern this repo mirrors
- `~/code/ak-ai-wrappers/ak-gemini/` — the Vertex Gemini wrapper this repo depends on; see its `cli.js` for the multimodal `generateContentStream` pattern we use
