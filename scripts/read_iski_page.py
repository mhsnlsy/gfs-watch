#!/usr/bin/env python3
"""Open İSKİ's public page like a visitor and save the DOM once the level is shown."""
import sys
from pathlib import Path

from playwright.sync_api import TimeoutError as PageTimeout, sync_playwright

from update_baraj_doluluk import SOURCE_URL

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    page = browser.new_page(locale="tr-TR", timezone_id="Europe/Istanbul")
    # Printed only to explain a failed run.
    page.on("response", lambda r: "genelOran" in r.url and print("genelOran HTTP", r.status))
    page.on("requestfailed", lambda r: "iski" in r.url and print("request failed:", r.url, r.failure))
    response = page.goto(SOURCE_URL, wait_until="domcontentloaded", timeout=90000)
    print("page HTTP", response.status if response else None)
    try:
        page.wait_for_function(
            r"/ORTALAMA BARAJ DOLULUK ORANI[\s\S]{0,40}\d[.,]\d+\s*%/.test(document.body.textContent)",
            timeout=90000,
        )
    except PageTimeout:
        print("value not shown; page text:", " ".join(page.inner_text("body").split())[:600])
    Path(sys.argv[1]).write_text(page.content(), encoding="utf-8")
    browser.close()
