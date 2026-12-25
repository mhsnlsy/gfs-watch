#!/usr/bin/env python3
"""One-time historical GFS/ECMWF verification backfill from MeteoPT + NOAA IGRA POR.

The script downloads the full-period Istanbul IGRA station archive once, probes
MeteoPT's actual historical run availability, then fetches only model cycles
needed by the station soundings and F+24..F+384 score leads. It never substitutes
analysis/reanalysis data for a forecast.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import copy
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from update_igra_observations import (  # noqa: E402
    PERIOD_OF_RECORD_URL,
    STATION_ID,
    STATION_LATITUDE,
    STATION_LONGITUDE,
    build_climatology,
    parse_zip,
    validate_climatology,
)

SINGLE_RUNS_API = "https://single-runs-api.open-meteo.com/v1/forecast"
MODEL_IDS = {
    "gfs": "ncep_gfs_global",
    "ecmwf": "ecmwf_ifs025",
}
RADIOSONDE_LATITUDE = STATION_LATITUDE
RADIOSONDE_LONGITUDE = STATION_LONGITUDE
ARCHIVE_START_UTC = datetime(2026, 4, 2, tzinfo=timezone.utc)
# GFS and AIGFS reach F+384; ECMWF and AIFS end at F+360 and simply have no
# points (hence no pairs) beyond that.
MAX_FORECAST_HOUR = 384
LEADS = tuple(range(24, MAX_FORECAST_HOUR + 1, 24))
VARIABLES = {
    "hgt500mb": "geopotential_height_500hpa_m",
    "tmp850mb": "temperature_850hpa_c",
}
MATCH_TOLERANCE_MINUTES = 90
FORECAST_SOURCE = (
    "Open-Meteo Single Runs API · NCEP GFS Global + ECMWF IFS 0.25° "
    "at NOAA IGRA TUM00017064 coordinates"
)
USER_AGENT = "Istanbul-Havasi/1.0 historical model-score backfill"
OUTPUT_PATH = ROOT / "site" / "data" / "model-score-backfill.json"
CLIMATOLOGY_PATH = ROOT / "data" / "igra-climatology.json"
SCHEMA = "istanbul-model-score-backfill.v1"


class RunUnavailable(Exception):
    """The provider does not expose this historical model cycle."""


def iso_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_utc(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def finite(value: Any) -> float | None:
    if value is None or isinstance(value, bool) or value == "":
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def values_from_field(field: Any) -> list:
    if isinstance(field, list):
        return field
    if not isinstance(field, dict):
        return []
    for key in ("values", "data", "forecast", "series"):
        value = field.get(key)
        if isinstance(value, list):
            return value
    return []


def request_json(url: str, timeout: int = 60, retries: int = 3) -> dict:
    last_error: Exception | None = None
    for attempt in range(retries):
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "Cache-Control": "no-cache",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                payload = response.read()
            doc = json.loads(payload.decode("utf-8"))
            if not isinstance(doc, dict):
                raise ValueError("Provider returned a non-object JSON document")
            return doc
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 404, 410):
                raise RunUnavailable(f"HTTP {exc.code}") from exc
            last_error = exc
            if exc.code not in (408, 425, 429, 500, 502, 503, 504):
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ValueError) as exc:
            last_error = exc
        if attempt + 1 < retries:
            time.sleep(min(2 ** attempt, 8))
    raise RuntimeError(f"Request failed after {retries} attempts: {last_error}")


def single_runs_url(model: str, run_dt: datetime) -> str:
    model_id = MODEL_IDS.get(model)
    if not model_id:
        raise ValueError(f"Unknown model: {model}")
    query = urllib.parse.urlencode({
        "latitude": f"{RADIOSONDE_LATITUDE:.4f}",
        "longitude": f"{RADIOSONDE_LONGITUDE:.4f}",
        "run": run_dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M"),
        "models": model_id,
        "hourly": "geopotential_height_500hPa,temperature_850hPa",
        "forecast_hours": str(MAX_FORECAST_HOUR + 1),
        "timezone": "GMT",
        "timeformat": "iso8601",
    })
    return SINGLE_RUNS_API + "?" + query


def extract_upper_air_points(doc: dict, run_dt: datetime) -> list[dict]:
    hourly = doc.get("hourly") if isinstance(doc.get("hourly"), dict) else {}
    times = hourly.get("time") if isinstance(hourly.get("time"), list) else []
    heights = hourly.get("geopotential_height_500hPa")
    temperatures = hourly.get("temperature_850hPa")
    if not times:
        raise RunUnavailable("Open-Meteo Single Runs returned no hourly valid times")

    # The first valid time must match the requested model initialisation.
    # This prevents a latest-cycle response from being mislabelled as a past run.
    first_valid = parse_utc(str(times[0]))
    if first_valid is None or abs((first_valid - run_dt).total_seconds()) > 90 * 60:
        actual = iso_utc(first_valid) if first_valid else "empty"
        raise RunUnavailable(
            f"Provider series starts at {actual}, expected {iso_utc(run_dt)}"
        )

    if not isinstance(heights, list):
        heights = []
    if not isinstance(temperatures, list):
        temperatures = []

    points = []
    for index, raw_time in enumerate(times):
        valid = parse_utc(str(raw_time))
        if valid is None:
            continue
        raw_lead = (valid - run_dt).total_seconds() / 3600
        lead = round(raw_lead)
        if abs(raw_lead - lead) > 0.01 or lead < 0 or lead > MAX_FORECAST_HOUR:
            continue
        height = finite(heights[index] if index < len(heights) else None)
        temperature = finite(temperatures[index] if index < len(temperatures) else None)
        if height is None and temperature is None:
            continue
        points.append({
            "forecast_hour": lead,
            "valid_time_utc": iso_utc(valid),
            "geopotential_height_500hpa_m": round(height, 1) if height is not None else None,
            "temperature_850hpa_c": round(temperature, 2) if temperature is not None else None,
        })

    if not any(point["geopotential_height_500hpa_m"] is not None for point in points):
        raise RunUnavailable("No 500 hPa geopotential-height forecast values")
    if not any(point["temperature_850hpa_c"] is not None for point in points):
        raise RunUnavailable("No 850 hPa temperature forecast values")
    return points


def fetch_model_run(model: str, run_id: str) -> list[dict]:
    run_dt = parse_utc(run_id)
    if run_dt is None or run_dt.hour not in (0, 12):
        raise ValueError(f"Invalid synoptic model run id: {run_id}")
    doc = request_json(single_runs_url(model, run_dt))
    return extract_upper_air_points(doc, run_dt)


def probe_model_start(model: str, now: datetime, max_days: int) -> tuple[str | None, list[dict]]:
    """Probe the exact-run archive from its documented start date."""
    requested_start = max(ARCHIVE_START_UTC, now - timedelta(days=max_days))
    first_day = datetime(
        requested_start.year, requested_start.month, requested_start.day,
        tzinfo=timezone.utc,
    )
    probes: list[dict] = []
    # Archive ingestion can be staggered by a cycle; move forward until the
    # first exact, verified historical run is returned.
    for offset in range(0, 14):
        day = first_day + timedelta(days=offset)
        for hour in (0, 12):
            run_dt = day.replace(hour=hour)
            if run_dt >= now - timedelta(hours=4):
                continue
            try:
                points = fetch_model_run(model, iso_utc(run_dt))
                probes.append({
                    "run_id_utc": iso_utc(run_dt),
                    "status": "available",
                    "paired_points": sum(
                        1 for item in points
                        if item["geopotential_height_500hpa_m"] is not None
                        and item["temperature_850hpa_c"] is not None
                    ),
                })
                return iso_utc(run_dt), probes
            except RunUnavailable as exc:
                probes.append({
                    "run_id_utc": iso_utc(run_dt),
                    "status": "unavailable",
                    "reason": str(exc)[:180],
                })
            except Exception as exc:
                probes.append({
                    "run_id_utc": iso_utc(run_dt),
                    "status": "error",
                    "reason": str(exc)[:180],
                })
    return None, probes


def nearest_point(points: list[dict], target: datetime) -> dict | None:
    best = None
    best_gap = MATCH_TOLERANCE_MINUTES * 60
    for point in points:
        stamp = parse_utc(point.get("valid_time_utc"))
        if stamp is None:
            continue
        gap = abs((stamp - target).total_seconds())
        if gap <= best_gap:
            best_gap = gap
            best = point
    return best


def sounding_requirements(
    soundings: list[dict],
    model_start: datetime,
    start_cutoff: datetime,
    now: datetime,
) -> tuple[dict[str, list[tuple[dict, int]]], dict[str, list[tuple[dict, int]]]]:
    required: dict[str, list[tuple[dict, int]]] = {}
    valid_soundings = 0
    for sounding in soundings:
        nominal = parse_utc(sounding.get("nominal_time_utc"))
        if nominal is None or nominal < start_cutoff or nominal > now:
            continue
        if nominal.hour not in (0, 12) or finite(sounding.get("nominal_hour_utc")) != nominal.hour:
            continue
        if not (sounding.get("levels") or {}).get("hgt500mb") and not (sounding.get("levels") or {}).get("tmp850mb"):
            continue
        valid_soundings += 1
        for lead in LEADS:
            run_dt = nominal - timedelta(hours=lead)
            if run_dt < model_start:
                continue
            run_id = iso_utc(run_dt)
            required.setdefault(run_id, []).append((sounding, lead))
    print(f"IGRA soundings in selected window: {valid_soundings}")
    return required, {}


def pairs_for_run(
    points: list[dict],
    required: list[tuple[dict, int]],
    climatology: dict,
) -> dict[str, dict[str, list[dict]]]:
    result: dict[str, dict[str, list[dict]]] = {
        "hgt500mb": {},
        "tmp850mb": {},
    }
    for sounding, lead in required:
        nominal_hour = str(sounding.get("nominal_hour_utc"))
        month = str(sounding.get("month_utc"))
        sounding_id = str(sounding.get("sounding_id") or "")
        for variable, forecast_field in VARIABLES.items():
            measured = (sounding.get("levels") or {}).get(variable)
            if not isinstance(measured, dict):
                continue
            observed_at = parse_utc(measured.get("valid_time_utc"))
            actual = finite(measured.get("value"))
            if observed_at is None or actual is None:
                continue
            model_point = nearest_point(points, observed_at)
            if model_point is None:
                continue
            forecast = finite(model_point.get(forecast_field))
            if forecast is None:
                continue
            normal = (
                (climatology.get("groups") or {})
                .get(month, {}).get(nominal_hour, {}).get(variable, {})
            )
            climate_mean = finite(normal.get("mean"))
            if climate_mean is None:
                continue
            result[variable].setdefault(str(lead), []).append({
                "forecast": forecast,
                "reference": actual,
                "forecastAnomaly": forecast - climate_mean,
                "referenceAnomaly": actual - climate_mean,
                "referenceRun": sounding_id,
                "referenceLead": finite(model_point.get("forecast_hour")),
                "validTime": measured.get("valid_time_utc"),
                "qualityFlag": measured.get("quality_flag") or "",
            })
    return result


def merge_pair_buckets(target: dict, incoming: dict) -> None:
    for variable, leads in incoming.items():
        target.setdefault(variable, {})
        for lead, pairs in leads.items():
            bucket = target[variable].setdefault(str(lead), [])
            seen = {str(pair.get("referenceRun")) for pair in bucket}
            for pair in pairs:
                key = str(pair.get("referenceRun"))
                if key not in seen:
                    bucket.append(pair)
                    seen.add(key)


def summarize_pairs(pairs: dict, model: str) -> dict:
    summary = {}
    for variable in VARIABLES:
        summary[variable] = {}
        for lead in LEADS:
            summary[variable][str(lead)] = len(
                ((pairs.get(model) or {}).get(variable) or {}).get(str(lead), [])
            )
    return summary


def load_previous_output() -> dict:
    try:
        doc = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        if doc.get("schema") == SCHEMA:
            return doc
    except (OSError, ValueError):
        pass
    return {}


def save_output(doc: dict) -> None:
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUTPUT_PATH.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    tmp.replace(OUTPUT_PATH)


def download_igra_period_of_record() -> tuple[bytes, str | None]:
    request = urllib.request.Request(
        PERIOD_OF_RECORD_URL,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/zip, application/octet-stream",
        },
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        data = response.read()
        if not data.startswith(b"PK"):
            raise ValueError("NOAA IGRA POR returned a non-ZIP response")
        return data, response.headers.get("Last-Modified")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-history-days", type=int, default=365)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if args.max_history_days < 30 or args.max_history_days > 3650:
        raise ValueError("--max-history-days must be between 30 and 3650")
    if args.workers < 1 or args.workers > 8:
        raise ValueError("--workers must be between 1 and 8")

    now = datetime.now(timezone.utc)
    print(f"Downloading NOAA IGRA full-period archive for {STATION_ID}...")
    por_zip, por_last_modified = download_igra_period_of_record()
    soundings = parse_zip(por_zip)
    if not soundings:
        raise RuntimeError("NOAA IGRA POR archive contains no usable Istanbul 00Z/12Z soundings")
    print(f"Parsed IGRA POR soundings: {len(soundings)}; Last-Modified: {por_last_modified}")

    climate = None
    try:
        climate = json.loads(CLIMATOLOGY_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        climate = None
    if not validate_climatology(climate or {}):
        climate = build_climatology(soundings)
        CLIMATOLOGY_PATH.parent.mkdir(parents=True, exist_ok=True)
        CLIMATOLOGY_PATH.write_text(
            json.dumps(climate, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )

    previous = load_previous_output()
    # The old MeteoPT backfill could receive the latest run for every
    # historical request and still publish a misleading empty "complete" file.
    # Do not resume that incompatible archive with the new exact-run provider.
    if (previous.get("source") or {}).get("forecast") != FORECAST_SOURCE:
        previous = {}
    # Cycles imported with a shorter horizon are fetched again; their existing
    # pairs stay (merge_pair_buckets skips duplicates).
    if previous and previous.get("max_forecast_hour") != MAX_FORECAST_HOUR:
        previous.pop("completed_run_ids", None)
        previous.pop("unavailable_run_ids", None)
    output = {
        "schema": SCHEMA,
        "max_forecast_hour": MAX_FORECAST_HOUR,
        "generated_at_utc": iso_utc(now),
        "source": {
            "observations": "NOAA NCEI IGRA 2.2 full period-of-record",
            "forecast": FORECAST_SOURCE,
            "forecast_archive_start_utc": iso_utc(ARCHIVE_START_UTC),
            "station_id": STATION_ID,
            "latitude": STATION_LATITUDE,
            "longitude": STATION_LONGITUDE,
            "quality_control": "IGRA QC flags; 500 hPa geopotential height and 850 hPa temperature only",
            "forecast_match_tolerance_minutes": MATCH_TOLERANCE_MINUTES,
            "climatology_period": "1991-2020",
        },
        "history_window": previous.get("history_window") or {},
        "coverage": previous.get("coverage") or {},
        "completed_run_ids": previous.get("completed_run_ids") or {"gfs": [], "ecmwf": []},
        "unavailable_run_ids": previous.get("unavailable_run_ids") or {"gfs": [], "ecmwf": []},
        "pairs": previous.get("pairs") or {
            "gfs": {"hgt500mb": {}, "tmp850mb": {}},
            "ecmwf": {"hgt500mb": {}, "tmp850mb": {}},
        },
    }

    earliest_by_model = {}
    probe_results = {}
    for model in ("gfs", "ecmwf"):
        print(f"Probing {model.upper()} historical archive...")
        earliest, probes = probe_model_start(model, now, args.max_history_days)
        earliest_by_model[model] = earliest
        probe_results[model] = probes
        print(f"{model.upper()} earliest successful probe: {earliest or 'not found'}")

    if not earliest_by_model["gfs"] or not earliest_by_model["ecmwf"]:
        output["status"] = "no_common_model_history"
        output["probe"] = probe_results
        output["error"] = "MeteoPT did not expose historical 500/850 hPa runs for both models in the probe window"
        save_output(output)
        print(json.dumps({"status": output["status"], "probe": probe_results}, ensure_ascii=False))
        return 0

    common_start = max(
        parse_utc(earliest_by_model["gfs"]),
        parse_utc(earliest_by_model["ecmwf"]),
    )
    # Use a common verification window for all score leads.
    # Every scored observation must have its full-horizon forecast run available.
    start_cutoff = max(
        now - timedelta(days=args.max_history_days),
        common_start + timedelta(hours=MAX_FORECAST_HOUR),
    )
    output["probe"] = probe_results
    output["history_window"] = {
        "forecast_run_start_utc": iso_utc(common_start),
        "valid_observation_start_utc": iso_utc(start_cutoff),
        "valid_observation_end_utc": iso_utc(now),
        "max_history_days": args.max_history_days,
        "igra_por_last_modified": por_last_modified,
        "por_sounding_count": len(soundings),
    }
    output["coverage"] = {
        "gfs": {"earliest_available_run_utc": earliest_by_model["gfs"]},
        "ecmwf": {"earliest_available_run_utc": earliest_by_model["ecmwf"]},
    }

    req_by_model = {}
    for model in ("gfs", "ecmwf"):
        required, _ = sounding_requirements(soundings, common_start, start_cutoff, now)
        req_by_model[model] = required

    completed = output["completed_run_ids"]
    unavailable = output["unavailable_run_ids"]
    all_errors = []
    if not any(req_by_model.get(model) for model in ("gfs", "ecmwf")):
        output["status"] = "partial"
        output["error"] = "No eligible IGRA soundings have a verified historical forecast-run window"
        output["generated_at_utc"] = iso_utc(datetime.now(timezone.utc))
        save_output(output)
        print(json.dumps({"status": output["status"], "error": output["error"]}, ensure_ascii=False))
        return 1

    for model in ("gfs", "ecmwf"):
        required = req_by_model[model]
        done = set(completed.get(model) or [])
        missing = [run_id for run_id in sorted(required) if run_id not in done]
        print(f"{model.upper()} required cycles: {len(required)}; already processed: {len(done)}; pending: {len(missing)}")

        def task(run_id: str):
            try:
                points = fetch_model_run(model, run_id)
                pairs = pairs_for_run(points, required[run_id], climate)
                return run_id, "ok", pairs, None
            except RunUnavailable as exc:
                return run_id, "unavailable", {}, str(exc)
            except Exception as exc:
                return run_id, "error", {}, str(exc)[:240]

        for offset in range(0, len(missing), max(args.workers * 4, 8)):
            batch = missing[offset:offset + max(args.workers * 4, 8)]
            with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
                futures = [pool.submit(task, run_id) for run_id in batch]
                for future in concurrent.futures.as_completed(futures):
                    run_id, status, pairs, error = future.result()
                    if status == "ok":
                        merge_pair_buckets(output["pairs"].setdefault(model, {}), pairs)
                        completed.setdefault(model, []).append(run_id)
                    elif status == "unavailable":
                        unavailable.setdefault(model, []).append(run_id)
                    else:
                        all_errors.append({"model": model, "run_id_utc": run_id, "error": error})
            output["completed_run_ids"][model] = sorted(set(completed.get(model) or []))
            output["unavailable_run_ids"][model] = sorted(set(unavailable.get(model) or []))
            output["generated_at_utc"] = iso_utc(datetime.now(timezone.utc))
            output["status"] = "partial"
            save_output(output)
            print(
                f"{model.upper()} progress: {min(offset + len(batch), len(missing))}/{len(missing)} "
                f"processed; complete={len(completed.get(model) or [])}, "
                f"unavailable={len(unavailable.get(model) or [])}"
            )

    output["pair_counts"] = {
        model: summarize_pairs(output["pairs"], model)
        for model in ("gfs", "ecmwf")
    }
    missing_pair_groups = [
        f"{model}/{variable}"
        for model in ("gfs", "ecmwf")
        for variable in VARIABLES
        if sum(output["pair_counts"][model][variable].values()) == 0
    ]
    output["errors"] = all_errors[:200]
    output["missing_pair_groups"] = missing_pair_groups
    # A backfill is complete only if it contains actual matched pairs in every
    # model/variable combination. Finishing an empty request list is not success.
    output["status"] = "complete" if not all_errors and not missing_pair_groups else "partial"
    if missing_pair_groups:
        output["error"] = "No matched historical pairs for: " + ", ".join(missing_pair_groups)
    output["completed_run_ids"] = {
        model: sorted(set(output["completed_run_ids"].get(model) or []))
        for model in ("gfs", "ecmwf")
    }
    output["unavailable_run_ids"] = {
        model: sorted(set(output["unavailable_run_ids"].get(model) or []))
        for model in ("gfs", "ecmwf")
    }
    output["generated_at_utc"] = iso_utc(datetime.now(timezone.utc))
    save_output(output)
    print(json.dumps({
        "status": output["status"],
        "history_window": output["history_window"],
        "gfs_completed_runs": len(output["completed_run_ids"]["gfs"]),
        "ecmwf_completed_runs": len(output["completed_run_ids"]["ecmwf"]),
        "gfs_unavailable_runs": len(output["unavailable_run_ids"]["gfs"]),
        "ecmwf_unavailable_runs": len(output["unavailable_run_ids"]["ecmwf"]),
        "pair_counts": output["pair_counts"],
        "transient_errors": len(all_errors),
        "missing_pair_groups": missing_pair_groups,
        "output": str(OUTPUT_PATH),
    }, ensure_ascii=False))
    return 0 if output["status"] == "complete" else 1


if __name__ == "__main__":
    raise SystemExit(main())
