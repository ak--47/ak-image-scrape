"""Template for adding a new image source to ak-image-scrape.

Copy this file to `python/scrape_<name>.py`, implement `fetch_urls()` and `download_image()`
for your source, then register the source in `lib/scrape.js`.

CLI contract (must match for orchestrator integration):
  python scrape_<name>.py --query "..." [--query "..."] --per-query N --min-dim N --out DIR

Output layout:
  <out>/<source-name>/<query-slug>/<index>.<ext>

See docs/ADDING_SOURCES.md for full guidance.
"""
import argparse
import io
import os
import sys
import traceback

import requests
from PIL import Image

# Replace with your source's name. Used as the subfolder under <out>/.
SOURCE_NAME = "TEMPLATE"


def slug(s: str) -> str:
    return s.replace(" ", "_").replace("/", "_")


def fetch_urls(query: str, max_count: int) -> list[str]:
    """Return up to max_count image URLs for the given query.

    Implement this for your source — could be HTTP API call, Selenium scrape, RSS, etc.
    Should NOT download or filter — orchestrator handles dedup + min-dim.
    """
    raise NotImplementedError("Implement fetch_urls() for your source")


def download_image(url: str, out_path: str, min_dim: int) -> bool:
    """Download a single image URL to out_path. Returns True on success."""
    try:
        resp = requests.get(url, timeout=8, headers={"User-Agent": "Mozilla/5.0"})
        if resp.status_code != 200:
            return False
        with Image.open(io.BytesIO(resp.content)) as im:
            if min(im.size) < min_dim:
                return False
            fmt = (im.format or "JPEG").lower()
            ext = "jpg" if fmt in ("jpeg", "mpo") else fmt
            target = f"{out_path}.{ext}"
            if im.mode in ("P", "RGBA") and ext == "jpg":
                im = im.convert("RGB")
            im.save(target)
        return True
    except Exception:
        return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", action="append", required=True)
    parser.add_argument("--per-query", type=int, default=100)
    parser.add_argument("--min-dim", type=int, default=600)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    out_root = os.path.join(args.out, SOURCE_NAME)

    for q in args.query:
        out_dir = os.path.join(out_root, slug(q))
        os.makedirs(out_dir, exist_ok=True)
        print(f"[{SOURCE_NAME}] {q!r} -> {out_dir}", flush=True)
        try:
            urls = fetch_urls(q, args.per_query)
        except Exception:
            traceback.print_exc()
            continue

        for i, url in enumerate(urls):
            base = os.path.join(out_dir, f"{i:04d}")
            download_image(url, base, args.min_dim)

    print(f"[{SOURCE_NAME}] done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
