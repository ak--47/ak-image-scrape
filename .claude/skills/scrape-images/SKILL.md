---
name: scrape-images
description: Scrape, AI-curate, and optionally upload reference images for any topic. Use when the user wants to collect images of a subject (e.g. "scrape 1000 totoro images", "get me reference art for cyberpunk samurai", "find me fantastic four 90s comic art and put it in GCS"). Wraps the ak-image-scrape CLI — figure out the right flags from the user's prompt, then run it.
---

# scrape-images

Wraps the `ak-image-scrape` CLI as a conversational interface. The user describes what they want; you translate to flags and run.

## When to use

User says any of:
- "scrape images of X"
- "get me reference art for X"
- "find me N images of X"
- "build me a folder of X images"
- "scrape X and upload to gs://..."

## How to interpret the prompt

Extract these from the user's request:

| Signal in prompt | Map to flag |
|---|---|
| Subject ("totoro", "fantastic four 90s") | `<query>` (positional) |
| "high res" / "big" / specific px | `--min-dim N` (default 600; bump to 800–1200 for "high res") |
| Number ("1000 images", "as many as possible") | `--per-query N` — divide target by ~5 sources × N queries |
| "curate" / "clean" / "good quality" / "filter out junk" | `--curate` |
| GCS URI in prompt | `--gcs-bucket gs://...` |
| Custom name / prefix ("call them tt-NNNN") | `--prefix tt` |
| Output dir mentioned | `--out path` (else default `./scraped/<slug>`) |
| Multiple search angles ("classic comic", "iconic poses") | `--queries-file` with one per line, OR run with primary positional only and add the variants in the file |

**Defaults you should keep unless told otherwise**: 5 sources all on, `--concurrency 5`, `--curate-concurrency 8`, `--gcs-concurrency 50`.

## Step-by-step

### 1. Confirm the spec

Echo back what you're about to do in one short bullet list. Get a thumbs-up before running — scrapes can take 5–30 minutes and burn API credits if `--curate` is on.

Example:
```
Plan:
- Query: "studio ghibli totoro"
- Sources: all 5 (bing, baidu, ddgs, jjlimm, gallerydl)
- Per-query: 100 (≈ 500 raw, ~150–250 after dedup)
- Curate: yes (Gemini 3.1 flash lite)
- Upload: gs://my-bucket/totoro/
- Output: ./scraped/totoro/
- Estimated cost: ~$0.05 curation, ~$0 storage
- Estimated time: 10–20 min
```

### 2. Pre-flight

Before invoking the CLI, verify:

```bash
# Is the CLI on PATH? If not, install or link:
which ak-image-scrape || npm install -g ak-image-scrape
# (or, from a local clone: cd /path/to/ak-image-scrape && npm link)

# Vertex auth (only if --curate)
gcloud auth application-default print-access-token >/dev/null 2>&1 || echo "Run: gcloud auth application-default login"

# GCS auth (only if --gcs-bucket); same ADC
```

You can also bypass install entirely: `npx ak-image-scrape "<query>" ...` — first run takes ~60–120s extra to bootstrap the Python venv into `~/.cache/ak-image-scrape/`.

If `--curate`, ensure `GOOGLE_CLOUD_PROJECT` is set or pass `--vertex-project`.

### 3. Run

Use the Bash tool with `run_in_background: true` for any non-trivial scrape (anything > 30s expected). Then poll with `TaskOutput` or read the log file `<out>/_logs/`.

```bash
ak-image-scrape "studio ghibli totoro" \
  --per-query 100 \
  --curate \
  --gcs-bucket gs://my-bucket/totoro/ \
  --prefix tt \
  --out ./scraped/totoro \
  --verbose
```

### 4. Report

When done, summarize: raw count, post-dedup, post-curate, uploaded count, paths. Don't dump full logs — point at `<out>/_logs/` if the user wants detail.

## Quick examples by intent

**"Get me 500 reference images of cyberpunk samurai, clean them up"**
```bash
ak-image-scrape "cyberpunk samurai" --per-query 100 --curate --prefix cs
```

**"Scrape 90s anime, just dump them somewhere, no AI"**
```bash
ak-image-scrape "90s anime" --per-query 50 --out ./90s-anime
```

**"Make me a folder of art deco posters and put them in gs://my-art/deco/"**
```bash
ak-image-scrape "art deco posters" --per-query 80 --curate \
  --gcs-bucket gs://my-art/deco/ --prefix ad
```

**"I want as many high-res totoro images as possible"**
```bash
# Multi-query for breadth, high min-dim
echo -e "studio ghibli totoro\ntotoro fan art\nmy neighbor totoro scene" > /tmp/totoro-queries.txt
ak-image-scrape "totoro" --queries-file /tmp/totoro-queries.txt \
  --per-query 100 --min-dim 1000 --curate --prefix tt
```

## When NOT to use this skill

- User wants a one-off image (use a search engine).
- User wants original/generated art (use Imagen / DALL-E skills).
- User wants images already on disk processed (use ImageMagick / sharp directly).
- User asks about the implementation of `ak-image-scrape` itself (read the repo, not this skill).

## Failure modes to watch for

- **Selenium scraper (jjlimm) returns 0** — DOM rot. Re-run without `--sources jjlimm`. Mention the regression.
- **Vertex auth error** — `gcloud auth application-default login` and retry.
- **GCS 403** — wrong project or bucket permissions; ADC account needs `storage.objectAdmin`.
- **Curate budget overrun** — kill the job (`Ctrl-C`) and re-run with `--resume` (default on); cached decisions persist in `<out>/.curate-cache.json`.
- **Disk fill** — `_raw/` can get big. Delete it after `final/` is uploaded.

## Reference

- CLI flags: `ak-image-scrape --help` (or README § Flags in the package)
- Architecture: `CLAUDE.md` in the package
- Adding sources: `docs/ADDING_SOURCES.md` in the package
