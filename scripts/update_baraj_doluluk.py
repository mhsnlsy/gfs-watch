#!/usr/bin/env python3
"""Read İSKİ's average reservoir level from the rendered public page.

The workflow opens https://iski.istanbul/baraj-doluluk/ in headless Chrome and
passes the dumped DOM here. On any failure the previous file is left untouched.
"""
from __future__ import annotations

import html
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

OUTPUT_PATH = Path(__file__).resolve().parents[1] / "site" / "data" / "istanbul-baraj-doluluk.json"
SOURCE_URL = "https://iski.istanbul/baraj-doluluk/"
TSI = timezone(timedelta(hours=3))
PATTERN = re.compile(
    r"ORTALAMA BARAJ DOLULUK ORANI\s*%?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%?"
    r".{0,80}?Güncelleme Zaman[ıi]\s*:\s*(\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2})",
    re.S,
)


def parse(dom: str) -> dict:
    """Return the document to publish; raise instead of guessing."""
    text = re.sub(r"<(script|style)\b.*?</\1>", " ", dom, flags=re.S | re.I)
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text)))
    match = PATTERN.search(text)
    if not match:
        raise ValueError("doluluk oranı sayfada bulunamadı")
    percent = float(match.group(1).replace(",", "."))
    if not 0 < percent <= 100:
        raise ValueError(f"geçersiz oran: {percent}")
    updated = datetime.strptime(match.group(2), "%d/%m/%Y %H:%M:%S").replace(tzinfo=TSI)
    return {
        "schema": "istanbul-baraj-doluluk.v1",
        "percent": percent,
        "source_updated_at": updated.isoformat(),
        "source": "İSKİ",
        "source_url": SOURCE_URL,
    }


def main() -> None:
    document = parse(Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace"))
    OUTPUT_PATH.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(document, ensure_ascii=False))


if __name__ == "__main__":
    main()
