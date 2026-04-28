"""DuckDuckGo image search scraper.

Output: <out>/ddgs/<query-slug>/0000.jpg ...
"""
import argparse
import io
import os
import sys
import traceback

import requests
from PIL import Image


def slug(s: str) -> str:
    return s.replace(" ", "_").replace("/", "_")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", action="append", required=True)
    parser.add_argument("--per-query", type=int, default=100)
    parser.add_argument("--min-dim", type=int, default=600)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    from ddgs import DDGS

    out_root = os.path.join(args.out, "ddgs")
    headers = {"User-Agent": "Mozilla/5.0"}

    for q in args.query:
        out_dir = os.path.join(out_root, slug(q))
        os.makedirs(out_dir, exist_ok=True)
        print(f"[ddgs] {q!r} -> {out_dir}", flush=True)
        try:
            results = list(DDGS().images(q, max_results=args.per_query))
        except Exception:
            traceback.print_exc()
            continue

        for i, r in enumerate(results):
            url = r.get("image")
            if not url:
                continue
            try:
                resp = requests.get(url, headers=headers, timeout=8)
                if resp.status_code != 200:
                    continue
                with Image.open(io.BytesIO(resp.content)) as im:
                    if min(im.size) < args.min_dim:
                        continue
                    fmt = (im.format or "JPEG").lower()
                    ext = "jpg" if fmt in ("jpeg", "mpo") else fmt
                    fp = os.path.join(out_dir, f"{i:04d}.{ext}")
                    if im.mode in ("P", "RGBA") and ext == "jpg":
                        im = im.convert("RGB")
                    im.save(fp)
            except Exception:
                pass

    print("[ddgs] done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
