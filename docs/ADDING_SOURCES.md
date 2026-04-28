# Adding a new image source

Step-by-step guide for adding a new scraper surface to ak-image-scrape.

## 1. Decide the language

- **Python** — best for community libs (icrawler, gallery-dl, ddgs, Selenium scrapers). Subprocess.
- **Node** — for npm-native sources or if you want to skip the venv layer. Add directly to `lib/scrape.js`.

This guide covers Python (the common case). For a Node source, register a different runner in `SOURCES` that calls a JS function rather than spawning Python.

## 2. Don't duplicate existing surfaces

Before writing code, check that your candidate source is not just a re-skin of one already in the registry. icrawler-Bing and DuckDuckGo overlap heavily (DDG syndicates Bing). Run a quick dedup-ratio test:

```sh
ak-image-scrape "your test query" --sources existing,candidate --per-query 50 --out /tmp/dedup-check
# Look at _logs/<source>.log for raw counts, then check the postprocess summary's `dup` count
```

If candidate adds < 20% unique survivors after dedup, skip adding it.

## 3. Create the scraper script

Copy `python/scrape_TEMPLATE.py` to `python/scrape_<name>.py`. The script MUST accept the standard CLI contract:

```
python python/scrape_<name>.py \
  --query "..." [--query "..."]   # repeatable
  --per-query <n>
  --min-dim <n>                   # advisory; lib/postprocess.js does final enforcement
  --out <dir>
```

Output: write images to `<out>/<source-name>/<query-slug>/0001.<ext>`. The `<source-name>` segment must match the `outDirName` you'll register in step 5.

Use `argparse` (stdlib) — no extra parser deps.

## 4. Add Python deps

If your scraper needs new packages, add them to `python/requirements.txt`. Bumping the file changes its SHA, so `lib/python-env.js` will re-bootstrap on next run.

```sh
echo 'my-new-lib>=1.0' >> python/requirements.txt
```

Pin a minimum version, not an exact one — locks rot fast.

## 5. Register the source

Edit `lib/scrape.js`:

```js
export const SOURCES = {
  bing: { script: 'scrape_icrawler.py', extraArgs: ['--engine', 'bing'], outDirName: 'bing' },
  // ...
  mynew: { script: 'scrape_mynew.py', extraArgs: [], outDirName: 'mynew' },
};
```

`--sources mynew,bing` now picks the new source. No CLI changes needed — yargs accepts any `--sources` value, and `lib/scrape.js` validates against `SOURCES` keys.

## 6. Add an integration test

Add a case to `test/integration/scrape.integration.test.js`:

```js
it('mynew downloads ≥3 images', async () => {
  const r = await runScrapeSource('scrape_mynew.py', [], 'mynew');
  expect(r.count, `stderr: ${r.stderr.slice(-500)}`).toBeGreaterThanOrEqual(3);
}, 180_000);
```

Run with `RUN_INTEGRATION=1 npm run test:integration -- -t mynew`.

## 7. Smoke test the full pipeline

```sh
npm link
ak-image-scrape "red apple" --sources mynew --per-query 10 --out /tmp/test-mynew
ls /tmp/test-mynew/final/  # should see PNGs
```

If using curate:

```sh
ak-image-scrape "red apple" --sources mynew --per-query 10 --curate --out /tmp/test-mynew
```

## 8. Update README

Add the source to the table in `README.md` § Sources. Note any quirks:
- CAPTCHA / rate limit risk
- Regional auth required
- Requires Chrome/Selenium
- Known DOM-rot risk (Selenium scrapers)

## 9. Commit checklist

- [ ] `python/scrape_<name>.py` created, follows CLI contract
- [ ] `python/requirements.txt` updated if new deps
- [ ] `lib/scrape.js` SOURCES entry added
- [ ] `test/integration/scrape.integration.test.js` test added
- [ ] `README.md` source table updated
- [ ] Smoke tested end-to-end with `npm link`
- [ ] Manual dedup-ratio check vs existing sources (don't duplicate surfaces)

## Repairing a Selenium scraper (DOM rot)

If a Selenium-based scraper (like `jjlimm`) starts returning 0 results:

1. Check `<out>/_logs/<source>.log` for the actual error.
2. Open the search URL in a real browser, inspect the new DOM.
3. Update the selectors / scroll loop in the Python script.
4. Re-run the integration test.

Don't try to "make it more robust" with try/excepts — let it crash loudly so the next breakage is obvious. The CLI's other 4 sources keep working in the meantime.

## Don't add a source that...

- Requires manual auth (login flows). Stick to public search.
- Needs paid API keys (defeats the "just point at a topic" UX).
- Re-scrapes a surface another source already covers.
- Returns thumbnails only (the `--min-dim` filter will kill them).
