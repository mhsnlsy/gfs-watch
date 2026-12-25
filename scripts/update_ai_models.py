#!/usr/bin/env python3
"""Collect ECMWF AIFS and NOAA AIGFS point forecasts for model verification.

Source: Open-Meteo Single Runs API (CC BY 4.0, free tier for non-commercial
sites without ads or subscriptions). GFS/ECMWF production data stays on MeteoPT;
this file only covers the two AI models.

Two incrementally maintained outputs:
  site/data/ai-model-runs.json      recent 00/06/12/18Z cycles (surface + radiosonde point)
  site/data/ai-score-backfill.json  500/850 hPa pairs for older, fully verified cycles

The newest cycles also reach the site within minutes through
istanbul-gfs-worker/src/ai-models.js (GitHub schedules are often hours late).
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import sys
import time
import urllib.error
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import backfill_model_score_history as history
from update_igra_observations import (
    STATION_ID,
    STATION_LATITUDE,
    STATION_LONGITUDE,
    parse_zip,
    validate_climatology,
)

ROOT = Path(__file__).resolve().parents[1]
RUNS_PATH = ROOT / "site" / "data" / "ai-model-runs.json"
BACKFILL_PATH = ROOT / "site" / "data" / "ai-score-backfill.json"
RUNS_SCHEMA = "istanbul-ai-model-runs.v2"
BACKFILL_SCHEMA = "istanbul-ai-score-backfill.v1"

MODELS = {
    "aifs": {"id": "ecmwf_aifs025_single", "label": "ECMWF AIFS Single 0.25°", "horizon": 360},
    "aigfs": {"id": "ncep_aigfs025", "label": "NOAA NCEP AIGFS 0.25°", "horizon": 384},
}
# Both surface and upper-air model fields use the same homepage point.
SURFACE_POINT = (41.09068801924453, 28.94343618192323)
RADIOSONDE_POINT = SURFACE_POINT

MAX_FORECAST_HOUR = history.MAX_FORECAST_HOUR
STEP_HOURS = 6  # native step of both models; hourly API values in between are interpolated
# The page verifies surface forecasts against 21 days of station observations;
# a forecast valid at the start of that window may be 16 days (F+384) older.
RECENT_DAYS = 37
# Older cycles are kept for 00/12Z only (the cycles ECMWF is archived for).
ALL_CYCLES_DAYS = 20
# A cycle enters the permanent archive once all its soundings (F+384) exist.
# RECENT_DAYS - MATURITY_DAYS is the overlap that prevents gaps between the files.
MATURITY_DAYS = 19
# Every cycle must reach this lead; a fresh one must reach the full horizon.
MINIMUM_REACH = 240
FRESH_CYCLE = timedelta(hours=48)
# A cycle older than this that the provider rejects is not going to appear.
GIVE_UP_AFTER = timedelta(days=4)
STALE_LIMIT = timedelta(hours=48)

SURFACE_HOURLY = "temperature_2m,wind_speed_10m,precipitation"
UPPER_HOURLY = "geopotential_height_500hPa,temperature_500hPa,temperature_850hPa"
ATTRIBUTION = {
    "provider": "Open-Meteo Single Runs API",
    "url": "https://open-meteo.com/",
    "licence": "CC BY 4.0",
    "licence_url": "https://open-meteo.com/en/license",
}


def request_url(model: str, run_dt: datetime, point: tuple[float, float], hourly: str) -> str:
    return history.SINGLE_RUNS_API + "?" + urllib.parse.urlencode({
        "latitude": str(point[0]),
        "longitude": str(point[1]),
        "run": run_dt.strftime("%Y-%m-%dT%H:%M"),
        "models": MODELS[model]["id"],
        "hourly": hourly,
        "forecast_hours": str(MAX_FORECAST_HOUR + 1),
        "wind_speed_unit": "kmh",
        "timezone": "GMT",
        "timeformat": "iso8601",
    })


def hourly_rows(doc: dict, run_dt: datetime) -> dict[int, dict]:
    """Map forecast hour -> raw hourly values, rejecting a mislabelled cycle."""
    hourly = doc.get("hourly") if isinstance(doc.get("hourly"), dict) else {}
    times = hourly.get("time") or []
    first = history.parse_utc(str(times[0])) if times else None
    if first is None or first != run_dt:
        raise history.RunUnavailable(f"Series does not start at {history.iso_utc(run_dt)}")
    rows = {}
    for index, raw in enumerate(times):
        valid = history.parse_utc(str(raw))
        lead = round((valid - run_dt).total_seconds() / 3600)
        rows[lead] = {
            key: history.finite(values[index]) if index < len(values) else None
            for key, values in hourly.items() if key != "time"
        }
    return rows


def surface_points(doc: dict, run_dt: datetime) -> list[dict]:
    rows = hourly_rows(doc, run_dt)
    points = []
    for lead in range(STEP_HOURS, MAX_FORECAST_HOUR + 1, STEP_HOURS):
        row = rows.get(lead) or {}
        temperature = row.get("temperature_2m")
        wind = row.get("wind_speed_10m")
        # Hourly precipitation is the preceding hour's total, so six of them
        # make the 6 h total. A missing hour means no total, never a partial one.
        rain = [(rows.get(hour) or {}).get("precipitation")
                for hour in range(lead - STEP_HOURS + 1, lead + 1)]
        total = None if any(value is None for value in rain) else round(sum(rain), 2)
        if temperature is None and wind is None and total is None:
            continue
        points.append({
            "forecast_hour": lead,
            "valid_time_utc": history.iso_utc(run_dt + timedelta(hours=lead)),
            "temperature_2m_c": temperature,
            "wind_speed_10m_kmh": wind,
            "precipitation_6h_mm": total,
        })
    return points


def upper_points(doc: dict, run_dt: datetime) -> list[dict]:
    rows = hourly_rows(doc, run_dt)
    points = []
    for lead in range(STEP_HOURS, MAX_FORECAST_HOUR + 1, STEP_HOURS):
        row = rows.get(lead) or {}
        height = row.get("geopotential_height_500hPa")
        temperature500 = row.get("temperature_500hPa")
        temperature = row.get("temperature_850hPa")
        if height is None and temperature500 is None and temperature is None:
            continue
        points.append({
            "forecast_hour": lead,
            "valid_time_utc": history.iso_utc(run_dt + timedelta(hours=lead)),
            "geopotential_height_500hpa_m": height,
            "temperature_500hpa_c": temperature500,
            "temperature_850hpa_c": temperature,
        })
    return points


def required_reach(model: str, run_dt: datetime, now: datetime | None = None) -> int:
    """A fresh cycle may still be publishing, so it waits for its full horizon."""
    age = (now or datetime.now(timezone.utc)) - run_dt
    return MODELS[model]["horizon"] if age < FRESH_CYCLE else MINIMUM_REACH


def complete_series(points: list[dict], fields: tuple[str, ...], reach: int = MINIMUM_REACH) -> bool:
    """True when every field reaches the given lead; guards against half-ingested cycles."""
    return all(
        any(point["forecast_hour"] >= reach and point.get(field) is not None
            for point in points)
        for field in fields
    )


def fetch_upper(model: str, run_dt: datetime) -> list[dict]:
    doc = history.request_json(
        request_url(model, run_dt, RADIOSONDE_POINT, UPPER_HOURLY), retries=5)
    points = upper_points(doc, run_dt)
    if not complete_series(points, ("geopotential_height_500hpa_m", "temperature_500hpa_c", "temperature_850hpa_c"),
                           required_reach(model, run_dt)):
        raise history.RunUnavailable("Upper-air series is not complete yet")
    return points


def fetch_recent_run(model: str, run_dt: datetime) -> dict:
    surface = surface_points(history.request_json(
        request_url(model, run_dt, SURFACE_POINT, SURFACE_HOURLY), retries=5), run_dt)
    if not complete_series(surface, ("temperature_2m_c", "wind_speed_10m_kmh", "precipitation_6h_mm"),
                           required_reach(model, run_dt)):
        raise history.RunUnavailable("Surface series is not complete yet")
    return {
        "run_id_utc": history.iso_utc(run_dt),
        "requested_hours": MAX_FORECAST_HOUR,
        "forecast_6_hourly": surface,
        "radiosonde_forecast_6_hourly": fetch_upper(model, run_dt),
    }


def cycles(start: datetime, end: datetime) -> list[datetime]:
    """All 00/06/12/18Z cycles in [start, end]."""
    current = start.replace(hour=0, minute=0, second=0, microsecond=0)
    result = []
    while current <= end:
        if current >= start:
            result.append(current)
        current += timedelta(hours=6)
    return result


def load(path: Path, schema: str) -> dict:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        return doc if doc.get("schema") == schema else {}
    except (OSError, ValueError):
        return {}


def write_json(path: Path, doc: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(path)


def run_parallel(function, items, workers: int):
    def safe(item):
        try:
            return item, function(item), None
        except Exception as exc:  # reported per cycle by the caller
            return item, None, exc

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        yield from pool.map(safe, items)


def update_recent(now: datetime, workers: int, errors: list) -> dict:
    previous = load(RUNS_PATH, RUNS_SCHEMA)
    start = max(now - timedelta(days=RECENT_DAYS), history.ARCHIVE_START_UTC)
    wanted = [run for run in cycles(start, now - timedelta(hours=4))
              if run.hour in (0, 12) or now - run <= timedelta(days=ALL_CYCLES_DAYS)]
    wanted_ids = {history.iso_utc(run) for run in wanted}
    models = {}
    for model in MODELS:
        kept = {
            run["run_id_utc"]: run
            for run in ((previous.get("models") or {}).get(model) or {}).get("runs", [])
            if run.get("run_id_utc") in wanted_ids
        }
        # Cycles stored with a shorter horizon are fetched again; the stored
        # copy stays until the longer one has actually arrived.
        missing = [run for run in wanted
                   if (kept.get(history.iso_utc(run)) or {}).get("requested_hours") != MAX_FORECAST_HOUR]
        for run_dt, result, error in run_parallel(
                lambda run: fetch_recent_run(model, run), missing, workers):
            if result:
                kept[result["run_id_utc"]] = result
            elif not isinstance(error, history.RunUnavailable):
                errors.append(f"{model} {history.iso_utc(run_dt)}: {str(error)[:200]}")
            else:
                print(f"{model} {history.iso_utc(run_dt)} not available: {error}")
        models[model] = {
            "label": MODELS[model]["label"],
            "provider_model_id": MODELS[model]["id"],
            "runs": [kept[key] for key in sorted(kept)],
        }
        print(f"{model} recent cycles: {len(kept)}/{len(wanted)}")

    unchanged = previous.get("models") == models
    doc = {
        "schema": RUNS_SCHEMA,
        "generated_at_utc": previous.get("generated_at_utc") if unchanged else history.iso_utc(now),
        "attribution": ATTRIBUTION,
        "surface_point": {"latitude": SURFACE_POINT[0], "longitude": SURFACE_POINT[1]},
        "upper_air_model_point": {"latitude": RADIOSONDE_POINT[0], "longitude": RADIOSONDE_POINT[1]},
        "radiosonde_observation_station": {
            "station_id": STATION_ID,
            "latitude": STATION_LATITUDE,
            "longitude": STATION_LONGITUDE,
        },
        "models": models,
    }
    write_json(RUNS_PATH, doc)
    return doc


def update_backfill(now: datetime, workers: int, errors: list, soundings: list, climate: dict) -> dict:
    previous = load(BACKFILL_PATH, BACKFILL_SCHEMA)
    pairs = previous.get("pairs") or {}
    # Pairs from a shorter horizon stay; their cycles are fetched once more.
    same_horizon = previous.get("max_forecast_hour") == MAX_FORECAST_HOUR
    completed = previous.get("completed_run_ids") or {} if same_horizon else {}
    unavailable = previous.get("unavailable_run_ids") or {} if same_horizon else {}
    required, _ = history.sounding_requirements(
        soundings, history.ARCHIVE_START_UTC, history.ARCHIVE_START_UTC, now)
    cutoff = now - timedelta(days=MATURITY_DAYS)
    changed = False
    for model in MODELS:
        pairs.setdefault(model, {name: {} for name in history.VARIABLES})
        done = set(completed.get(model) or [])
        gone = set(unavailable.get(model) or [])
        missing = [run_id for run_id in sorted(required)
                   if run_id not in done and run_id not in gone
                   and history.parse_utc(run_id) <= cutoff]
        print(f"{model} archive: {len(done)} done, {len(missing)} pending")
        for run_id, points, error in run_parallel(
                lambda item: fetch_upper(model, history.parse_utc(item)), missing, workers):
            if points:
                history.merge_pair_buckets(
                    pairs[model], history.pairs_for_run(points, required[run_id], climate))
                done.add(run_id)
                changed = True
            elif isinstance(error, history.RunUnavailable):
                if now - history.parse_utc(run_id) > GIVE_UP_AFTER:
                    gone.add(run_id)
                    changed = True
                print(f"{model} {run_id} not available: {error}")
            else:
                errors.append(f"{model} {run_id}: {str(error)[:200]}")
        completed[model] = sorted(done)
        unavailable[model] = sorted(gone)

    doc = {
        "schema": BACKFILL_SCHEMA,
        "max_forecast_hour": MAX_FORECAST_HOUR,
        "generated_at_utc": history.iso_utc(now) if changed or not previous
        else previous.get("generated_at_utc"),
        "attribution": ATTRIBUTION,
        "source": {
            "observations": "NOAA NCEI IGRA 2.2 full period-of-record",
            "station_id": STATION_ID,
            "forecast_archive_start_utc": history.iso_utc(history.ARCHIVE_START_UTC),
            "forecast_match_tolerance_minutes": history.MATCH_TOLERANCE_MINUTES,
            "climatology_period": "1991-2020",
        },
        "completed_run_ids": completed,
        "unavailable_run_ids": unavailable,
        "pair_counts": {model: history.summarize_pairs(pairs, model) for model in MODELS},
        "pairs": pairs,
    }
    write_json(BACKFILL_PATH, doc)
    return doc


def refresh_backfill(now: datetime, workers: int, errors: list, climate: dict,
                     download=None, pause: float = 10.0) -> dict:
    """Update the score archive from NOAA IGRA; if NOAA is down keep the published one.

    The AIFS/AIGFS forecasts are already collected by now, so an IGRA outage (HTTP 503)
    must not throw them away. Verification pairs catch up on the next successful run.
    """
    download = download or history.download_igra_period_of_record
    for attempt in range(1, 4):
        try:
            por_zip, _ = download()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            errors.append(f"IGRA download attempt {attempt}/3 failed: {error}")
            if attempt < 3:
                time.sleep(pause * attempt)
            continue
        return update_backfill(now, workers, errors, parse_zip(por_zip), climate)
    previous = load(BACKFILL_PATH, BACKFILL_SCHEMA)
    if not previous.get("pair_counts"):
        raise RuntimeError("NOAA IGRA is unavailable and there is no published score archive to keep")
    errors.append("IGRA unavailable: kept the previously published score archive")
    return previous


def problems(now: datetime, recent: dict, backfill: dict) -> list[str]:
    """Reasons the published data must not be considered healthy."""
    found = []
    for model in MODELS:
        runs = recent["models"][model]["runs"]
        if not runs or now - history.parse_utc(runs[-1]["run_id_utc"]) > STALE_LIMIT:
            found.append(f"{model}: no cycle newer than {STALE_LIMIT}")
        for variable in history.VARIABLES:
            if not sum(backfill["pair_counts"][model][variable].values()):
                found.append(f"{model}/{variable}: no verified archive pairs")
    return found


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workers", type=int, default=3)
    args = parser.parse_args()
    now = datetime.now(timezone.utc)

    climate = json.loads(history.CLIMATOLOGY_PATH.read_text(encoding="utf-8"))
    if not validate_climatology(climate):
        raise RuntimeError("data/igra-climatology.json is invalid")

    errors: list[str] = []
    recent = update_recent(now, args.workers, errors)
    backfill = refresh_backfill(now, args.workers, errors, climate)

    for line in errors[:40]:
        print("transient error:", line, file=sys.stderr)
    found = problems(now, recent, backfill)
    for line in found:
        print("problem:", line, file=sys.stderr)
    print(json.dumps({"pair_counts": backfill["pair_counts"], "transient_errors": len(errors)}))
    # Transient errors are retried on the next schedule; only unhealthy data fails.
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
