#!/usr/bin/env python3
"""Refresh the sea surface temperature off Istanbul's Black Sea coast.

Source: Open-Meteo Marine API (Météo-France / Copernicus Marine analysis,
CC BY 4.0, free tier for non-commercial sites). The homepage sea-effect badge
reads the output. On any failure the previous file is left untouched, and the
badge ignores it once it is too old.
"""
from __future__ import annotations

import json
import math
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / "site" / "data" / "istanbul-north-sst.json"
SCHEMA = "istanbul-north-sst.v1"
API = "https://marine-api.open-meteo.com/v1/marine"
# A few kilometres offshore, west to east along the northern coast.
POINTS = (
    ("Karaburun açıkları", 41.40, 28.68),
    ("Kilyos açıkları", 41.31, 29.03),
    ("Rumeli Feneri açıkları", 41.29, 29.14),
    ("Şile açıkları", 41.23, 29.61),
)
MIN_POINTS = 2
VALID_RANGE_C = (2.0, 32.0)  # southern Black Sea surface water
MAX_SOURCE_AGE = timedelta(hours=48)


def request_url() -> str:
    return API + "?" + urllib.parse.urlencode({
        "latitude": ",".join(f"{lat:.2f}" for _, lat, _ in POINTS),
        "longitude": ",".join(f"{lon:.2f}" for _, _, lon in POINTS),
        "current": "sea_surface_temperature",
        "cell_selection": "sea",
        "timezone": "GMT",
    })


def fetch(attempts: int = 4) -> object:
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(request_url(), headers={"User-Agent": "istanbulunhavasi.com"})
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except (OSError, ValueError) as exc:
            if attempt == attempts:
                raise
            print(f"attempt {attempt} failed: {exc}", file=sys.stderr)
            time.sleep(15 * attempt)


def build_document(payload: object, now: datetime) -> dict:
    """Average the usable points; raise instead of publishing a guess."""
    # One location comes back as an object, several as a list in request order.
    answers = payload if isinstance(payload, list) else [payload]
    if len(answers) != len(POINTS):
        raise ValueError(f"expected {len(POINTS)} locations, got {len(answers)}")
    points, times = [], []
    for (name, lat, lon), answer in zip(POINTS, answers):
        current = (answer or {}).get("current") or {}
        value = current.get("sea_surface_temperature")
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            continue
        if not VALID_RANGE_C[0] <= value <= VALID_RANGE_C[1]:
            continue
        observed = datetime.fromisoformat(str(current.get("time"))).replace(tzinfo=timezone.utc)
        if abs(now - observed) > MAX_SOURCE_AGE:
            continue
        times.append(observed)
        points.append({"name": name, "latitude": lat, "longitude": lon, "sst_c": value})
    if len(points) < MIN_POINTS:
        raise ValueError(f"only {len(points)} usable sea points")
    iso = lambda value: value.strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema": SCHEMA,
        "updated_at_utc": iso(now),
        "valid_at_utc": iso(min(times)),
        "average_c": round(sum(p["sst_c"] for p in points) / len(points), 1),
        "location": "İstanbul'un kuzeyi, Karadeniz kıyısı açıkları",
        "points": points,
        "source": "Open-Meteo Marine API · Météo-France / E.U. Copernicus Marine Service",
        "source_url": "https://open-meteo.com/en/docs/marine-weather-api",
        "licence": "CC BY 4.0",
    }


def main() -> int:
    document = build_document(fetch(), datetime.now(timezone.utc))
    temporary = OUTPUT_PATH.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(OUTPUT_PATH)
    print(json.dumps(document, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
