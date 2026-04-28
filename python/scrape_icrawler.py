"""icrawler scraper: Bing or Baidu engine.

Standard CLI contract:
  python scrape_icrawler.py --query "..." [--query "..."] --per-query N --min-dim N --out DIR --engine bing|baidu

Output: <out>/<source>/<query-slug>/0001.jpg ...
where <source> = "bing" or "baidu" (matches --engine).
"""
import argparse
import os
import sys
import traceback


def slug(s: str) -> str:
    return s.replace(" ", "_").replace("/", "_")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", action="append", required=True, help="Search query (repeatable)")
    parser.add_argument("--per-query", type=int, default=100)
    parser.add_argument("--min-dim", type=int, default=600)
    parser.add_argument("--out", required=True, help="Output root dir")
    parser.add_argument("--engine", choices=["bing", "baidu"], default="bing")
    args = parser.parse_args()

    if args.engine == "bing":
        from icrawler.builtin import BingImageCrawler as Crawler
    else:
        from icrawler.builtin import BaiduImageCrawler as Crawler

    out_root = os.path.join(args.out, args.engine)
    min_size = (args.min_dim, args.min_dim)

    failures = 0
    for q in args.query:
        out_dir = os.path.join(out_root, slug(q))
        os.makedirs(out_dir, exist_ok=True)
        print(f"[icrawler-{args.engine}] {q!r} -> {out_dir}", flush=True)
        try:
            crawler = Crawler(
                storage={"root_dir": out_dir},
                downloader_threads=4,
                log_level=30,
            )
            crawler.crawl(keyword=q, max_num=args.per_query, min_size=min_size)
        except Exception:
            traceback.print_exc()
            failures += 1

    print(f"[icrawler-{args.engine}] done ({failures} query failures)", flush=True)
    return 0 if failures == 0 else 0  # don't fail whole pipeline on partial query failure


if __name__ == "__main__":
    sys.exit(main())
