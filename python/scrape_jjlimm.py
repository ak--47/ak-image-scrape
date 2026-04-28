"""JJLimm Selenium-Bing scraper (patched + vendored).

Originally from JJLimmm/Website-Image-Scraper. Heavily patched in this repo:
- Updated to Selenium 4 API (Service + options pattern)
- webdriver-manager for chromedriver auto-install (no bundled binaries)
- Working Bing image search URL (original used a broken insightstoken URL)
- New scroll loop using `a.iusc[m]` JSON metadata blocks (current Bing DOM)

Output: <out>/jjlimm/<query-slug>/0001.png ...
"""
import argparse
import io
import json
import os
import sys
import time
import traceback
from urllib.parse import quote_plus

import requests
from PIL import Image


def slug(s: str) -> str:
    return s.replace(" ", "_").replace("/", "_")


def make_driver(headless: bool = True):
    from selenium import webdriver
    from selenium.webdriver.chrome.options import Options
    from selenium.webdriver.chrome.service import Service
    from webdriver_manager.chrome import ChromeDriverManager

    options = Options()
    if headless:
        options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-blink-features=AutomationControlled")
    service = Service(ChromeDriverManager().install())
    driver = webdriver.Chrome(service=service, options=options)
    driver.set_window_size(1400, 1050)
    return driver


def find_image_urls(driver, query: str, max_count: int):
    from selenium.webdriver.common.by import By

    url = f"https://www.bing.com/images/search?q={quote_plus(query)}&form=HDRSC2&first=1"
    driver.get(url)
    time.sleep(2)

    urls = []
    seen = set()
    scrolls = 0
    while len(urls) < max_count and scrolls < 60:
        elements = driver.find_elements(By.CSS_SELECTOR, "a.iusc")
        for el in elements:
            m = el.get_attribute("m")
            if not m:
                continue
            try:
                data = json.loads(m)
                murl = data.get("murl") or data.get("turl")
            except Exception:
                continue
            if murl and murl.startswith("http") and murl not in seen:
                seen.add(murl)
                urls.append(murl)
                if len(urls) >= max_count:
                    break
        driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
        time.sleep(1.5)
        scrolls += 1
    return urls


def save_images(urls, out_dir: str, query: str, min_dim: int):
    os.makedirs(out_dir, exist_ok=True)
    base = "".join(c for c in query if c.isalnum())
    for indx, url in enumerate(urls):
        try:
            r = requests.get(url, timeout=8)
            if r.status_code != 200:
                continue
            with Image.open(io.BytesIO(r.content)) as im:
                if min(im.size) < min_dim:
                    continue
                fp = os.path.join(out_dir, f"{base}{indx}.png")
                if im.mode in ("P", "RGBA"):
                    im = im.convert("RGBA")
                else:
                    im = im.convert("RGB")
                try:
                    im.save(fp)
                except OSError:
                    im.convert("RGB").save(fp)
        except Exception:
            pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", action="append", required=True)
    parser.add_argument("--per-query", type=int, default=100)
    parser.add_argument("--min-dim", type=int, default=600)
    parser.add_argument("--out", required=True)
    parser.add_argument("--no-headless", action="store_true")
    args = parser.parse_args()

    out_root = os.path.join(args.out, "jjlimm")

    for q in args.query:
        out_dir = os.path.join(out_root, slug(q))
        os.makedirs(out_dir, exist_ok=True)
        print(f"[jjlimm] {q!r} -> {out_dir}", flush=True)
        driver = None
        try:
            driver = make_driver(headless=not args.no_headless)
            urls = find_image_urls(driver, q, args.per_query)
            print(f"[jjlimm] {q!r} found {len(urls)} URLs", flush=True)
            save_images(urls, out_dir, q, args.min_dim)
        except Exception:
            traceback.print_exc()
        finally:
            if driver is not None:
                try:
                    driver.quit()
                except Exception:
                    pass

    print("[jjlimm] done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
