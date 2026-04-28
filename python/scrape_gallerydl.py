"""gallery-dl scraper for DeviantArt + ArtStation search URLs.

Shells out to the gallery-dl CLI (installed in the same venv).
Output: <out>/gallerydl/<deviantart|artstation>/Search/<query>/...
"""
import argparse
import os
import shutil
import subprocess
import sys
from urllib.parse import quote_plus


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", action="append", required=True)
    parser.add_argument("--per-query", type=int, default=50)
    parser.add_argument("--min-dim", type=int, default=600)  # accepted for API parity, not enforced here
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    out_root = os.path.join(args.out, "gallerydl")
    os.makedirs(out_root, exist_ok=True)

    gdl = shutil.which("gallery-dl")
    if not gdl:
        print("[gallerydl] ERROR: gallery-dl not found on PATH (venv broken?)", file=sys.stderr)
        return 1

    # Per-query: split between deviantart and artstation
    half = max(1, args.per_query // 2)

    for q in args.query:
        encoded = quote_plus(q)
        for url, label in [
            (f"https://www.deviantart.com/search?q={encoded}", "deviantart"),
            (f"https://www.artstation.com/search?query={encoded}", "artstation"),
        ]:
            print(f"[gallerydl/{label}] {url}", flush=True)
            try:
                subprocess.run(
                    [gdl, "--range", f"1-{half}", "-d", out_root, "-q", url],
                    timeout=600,
                    check=False,
                )
            except subprocess.TimeoutExpired:
                print(f"[gallerydl/{label}] timeout for {q!r}", flush=True)
            except Exception as e:
                print(f"[gallerydl/{label}] error {e}", flush=True)

    print("[gallerydl] done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
