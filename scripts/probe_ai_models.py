#!/usr/bin/env python3
"""Temporary: print what Open-Meteo Single Runs really returns for the AI models."""
import json, time, urllib.parse, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone

API = "https://single-runs-api.open-meteo.com/v1/forecast"
MODELS = ["ncep_aigfs025"]
HOURLY = ("geopotential_height_500hPa,temperature_850hPa,temperature_2m,"
          "wind_speed_10m,precipitation")

def fetch(model, run):
    q = urllib.parse.urlencode({"latitude": "40.9000", "longitude": "29.1500",
        "run": run.strftime("%Y-%m-%dT%H:%M"), "models": model, "hourly": HOURLY,
        "forecast_hours": "241", "timezone": "GMT", "wind_speed_unit": "kmh"})
    last = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(API + "?" + q, timeout=60) as r:
                return json.load(r), None
        except urllib.error.HTTPError as e:
            return None, f"HTTP {e.code} {e.read()[:300].decode(errors='replace')}"
        except Exception as e:
            last = str(e)[:200]; time.sleep(3 * (attempt + 1))
    return None, last

now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
base = now.replace(hour=0) - timedelta(days=1)
runs = [base, base.replace(hour=6), base.replace(hour=12)]
runs += [datetime(2026, m, d, h, tzinfo=timezone.utc) for m, d, h in
         [(4, 3, 0), (5, 1, 0), (7, 1, 12), (9, 1, 0), (11, 10, 12)]]
for model in MODELS:
    for run in runs:
        doc, err = fetch(model, run)
        if err:
            print("PROBE", model, run.isoformat(), err); continue
        h = doc["hourly"]; t = h["time"]
        print("PROBE", model, run.isoformat(), "first", t[0], "last", t[-1], "n", len(t),
              "point", doc.get("latitude"), doc.get("longitude"))
        for k, v in h.items():
            if k == "time": continue
            idx = [i for i, x in enumerate(v) if x is not None]
            print("PROBE    ", k, doc["hourly_units"].get(k), "values", len(idx),
                  "from", t[idx[0]] if idx else None, "to", t[idx[-1]] if idx else None,
                  "sample", v[0:20])
