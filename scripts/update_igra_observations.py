#!/usr/bin/env python3
"""Fetch and reduce NOAA IGRA 2.2 soundings for Istanbul upper-air verification."""
from __future__ import annotations

import argparse
import io
import json
import math
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable, TextIO

STATION_ID = "TUM00017064"
STATION_NAME = "ISTANBUL BOLGE"
STATION_LATITUDE = 40.9113
STATION_LONGITUDE = 29.1558
STATION_ELEVATION_M = 18.0
RECENT_INDEX_URL = (
    "https://www.ncei.noaa.gov/data/integrated-global-radiosonde-archive/"
    "access/data-y2d/"
)
PERIOD_OF_RECORD_URL = (
    "https://www.ncei.noaa.gov/data/integrated-global-radiosonde-archive/"
    f"access/data-por/{STATION_ID}-data.txt.zip"
)
CLIMATOLOGY_START_YEAR = 1991
CLIMATOLOGY_END_YEAR = 2020
OBSERVATION_WINDOW_DAYS = 45
CLIMATOLOGY_PATH = Path("data/igra-climatology.json")
OUTPUT_PATH = Path("site/data/igra-observations.json")
USER_AGENT = "Istanbul-Havasi/1.0 (NOAA IGRA radiosonde verification)"


def as_int(raw: str) -> int | None:
    try:
        value = int(raw.strip())
    except (TypeError, ValueError):
        return None
    return value


def iso_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_header(line: str) -> dict | None:
    """Parse the fixed-column IGRA 2 sounding header (99-character layout)."""
    if not line.startswith("#") or len(line) < 71:
        return None
    station = line[1:12].strip()
    year = as_int(line[13:17])
    month = as_int(line[18:20])
    day = as_int(line[21:23])
    hour = as_int(line[24:26])
    release = as_int(line[27:31])
    num_levels = as_int(line[32:36])
    if station != STATION_ID or None in (year, month, day, num_levels):
        return None
    if num_levels < 0 or num_levels > 1000:
        return None
    try:
        base_date = datetime(year, month, day, tzinfo=timezone.utc)
    except ValueError:
        return None

    nominal = base_date.replace(hour=hour) if hour is not None and 0 <= hour <= 23 else None
    release_time = None
    if release is not None and 0 <= release <= 2359:
        release_hour, release_minute = divmod(release, 100)
        if release_hour <= 23 and release_minute <= 59:
            release_time = base_date.replace(hour=release_hour, minute=release_minute)
            # RELTIME is HHMM, while the nominal 00Z launch can be released
            # shortly before midnight on the previous calendar day. Place the
            # release clock on the date nearest to the nominal sounding time.
            if nominal is not None:
                difference = release_time - nominal
                if difference > timedelta(hours=12):
                    release_time -= timedelta(days=1)
                elif difference < -timedelta(hours=12):
                    release_time += timedelta(days=1)
    if release_time is None:
        release_time = nominal or base_date
    if nominal is None:
        nominal = release_time
    nominal_hour = hour if hour in (0, 12) else release_time.hour if release_time.hour in (0, 12) else None
    return {
        "station_id": station,
        "year": year,
        "month": month,
        "day": day,
        "hour": hour,
        "nominal_time": nominal,
        "nominal_hour": nominal_hour,
        "release_time": release_time,
        "num_levels": num_levels,
    }


def parse_level(line: str) -> dict | None:
    """Parse one IGRA fixed-width data level record."""
    if len(line) < 51:
        return None
    return {
        "level_type": as_int(line[0:1]),
        "elapsed": as_int(line[3:8]),
        "pressure": as_int(line[9:15]),
        "pressure_flag": line[15:16].strip(),
        "geopotential_height": as_int(line[16:21]),
        "height_flag": line[21:22].strip(),
        "temperature": as_int(line[22:27]),
        "temperature_flag": line[27:28].strip(),
    }


def quality_value(value: int | None, flag: str, minimum: float, maximum: float) -> float | None:
    """Accept numeric IGRA values with blank/A/B QC indicators only."""
    if value is None or value in (-8888, -9999) or flag not in ("", "A", "B"):
        return None
    scaled = float(value)
    if not math.isfinite(scaled) or not minimum <= scaled <= maximum:
        return None
    return scaled


def level_observation(level: dict, header: dict, variable: str) -> dict | None:
    if level.get("level_type") != 1:
        return None
    pressure = level.get("pressure")
    if pressure != (50000 if variable == "hgt500mb" else 85000):
        return None
    if level.get("pressure_flag", "") not in ("", "A", "B"):
        return None

    if variable == "hgt500mb":
        value = quality_value(level.get("geopotential_height"), level.get("height_flag"), 3000, 7000)
        value_name = "geopotential_height_m"
        qc_flag = level.get("height_flag", "")
    else:
        value = quality_value(level.get("temperature"), level.get("temperature_flag"), -1000, 500)
        value = None if value is None else value / 10.0
        value_name = "temperature_c"
        qc_flag = level.get("temperature_flag", "")
    if value is None:
        return None

    elapsed = level.get("elapsed")
    time_basis = "release+elapsed"
    observed_at = header["release_time"]
    if elapsed is not None and elapsed not in (-8888, -9999) and elapsed >= 0:
        minutes, seconds = divmod(elapsed, 100)
        if seconds <= 59 and minutes <= 600:
            observed_at = observed_at + timedelta(minutes=minutes, seconds=seconds)
        else:
            time_basis = "release"
    else:
        time_basis = "release"

    return {
        "value": round(value, 2 if variable == "tmp850mb" else 1),
        "valid_time_utc": iso_utc(observed_at),
        "pressure_hpa": 500 if variable == "hgt500mb" else 850,
        "elapsed_seconds": (
            (elapsed // 100) * 60 + elapsed % 100
            if elapsed is not None and elapsed not in (-8888, -9999) and elapsed >= 0
            and elapsed % 100 <= 59 else None
        ),
        "time_basis": time_basis,
        "quality_flag": qc_flag,
        "pressure_quality_flag": level.get("pressure_flag", ""),
    }


def make_sounding(header: dict, levels: list[dict]) -> dict | None:
    nominal_hour = header["nominal_hour"]
    if nominal_hour not in (0, 12):
        return None

    found = {}
    for level in levels:
        for variable in ("hgt500mb", "tmp850mb"):
            candidate = level_observation(level, header, variable)
            if candidate is not None and variable not in found:
                found[variable] = candidate

    if not found:
        return None

    nominal = header["nominal_time"]
    return {
        "sounding_id": f'{STATION_ID}-{nominal:%Y%m%d%H}',
        "nominal_time_utc": iso_utc(nominal),
        "nominal_hour_utc": nominal_hour,
        "month_utc": header["month"],
        "release_time_utc": iso_utc(header["release_time"]),
        "levels": found,
    }


def iter_soundings(stream: TextIO) -> Iterable[dict]:
    header = None
    levels: list[dict] = []
    consumed = 0
    for raw in stream:
        line = raw.rstrip("\r\n")
        if line.startswith("#"):
            if header is not None:
                sounding = make_sounding(header, levels)
                if sounding:
                    yield sounding
            header = parse_header(line)
            levels = []
            consumed = 0
        elif header is not None and line.strip():
            consumed += 1
            parsed = parse_level(line)
            if parsed is not None:
                levels.append(parsed)
            if consumed >= header["num_levels"]:
                sounding = make_sounding(header, levels)
                if sounding:
                    yield sounding
                header = None
                levels = []
                consumed = 0
    if header is not None:
        sounding = make_sounding(header, levels)
        if sounding:
            yield sounding


def parse_text(text: str) -> list[dict]:
    return list(iter_soundings(io.StringIO(text)))


def discover_recent_archive_urls() -> list[str]:
    """Find the latest and previous year-to-date station ZIPs for year-boundary coverage."""
    import re

    request = urllib.request.Request(
        RECENT_INDEX_URL,
        headers={"User-Agent": USER_AGENT, "Accept": "text/html"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        index = response.read().decode("utf-8", errors="replace")
    pattern = re.compile(re.escape(STATION_ID) + r"-data-beg(\d{4})\.txt\.zip")
    years = sorted({int(match.group(1)) for match in pattern.finditer(index)}, reverse=True)
    if not years:
        raise RuntimeError(f"NOAA IGRA data-y2d index contains no recent archive for {STATION_ID}")
    # The current year's file alone cannot cover the trailing 45 days in January.
    return [
        RECENT_INDEX_URL + f"{STATION_ID}-data-beg{year}.txt.zip"
        for year in years[:2]
    ]


def download_zip(url: str, timeout: int = 180) -> tuple[bytes, str | None]:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/zip, application/octet-stream"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = response.read()
        if not data.startswith(b"PK"):
            raise ValueError(f"NOAA returned a non-ZIP response for {url}")
        return data, response.headers.get("Last-Modified")


def parse_zip(data: bytes) -> list[dict]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        names = [name for name in archive.namelist() if name.lower().endswith(".txt")]
        if len(names) != 1:
            raise ValueError(f"Expected one IGRA text file in ZIP, found {names}")
        with archive.open(names[0], "r") as binary:
            wrapper = io.TextIOWrapper(binary, encoding="ascii", errors="replace")
            return list(iter_soundings(wrapper))


def build_climatology(soundings: Iterable[dict]) -> dict:
    buckets: dict[tuple[int, int, str], list[float]] = defaultdict(list)
    for sounding in soundings:
        nominal = datetime.fromisoformat(sounding["nominal_time_utc"].replace("Z", "+00:00"))
        if not CLIMATOLOGY_START_YEAR <= nominal.year <= CLIMATOLOGY_END_YEAR:
            continue
        hour = sounding["nominal_hour_utc"]
        month = sounding["month_utc"]
        for variable, level in sounding.get("levels", {}).items():
            value = float(level["value"])
            buckets[(month, hour, variable)].append(value)

    result: dict[str, dict[str, dict]] = {}
    for (month, hour, variable), values in buckets.items():
        if len(values) < 30:
            continue
        result.setdefault(str(month), {}).setdefault(str(hour), {})[variable] = {
            "mean": round(sum(values) / len(values), 3),
            "n": len(values),
            "period": f"{CLIMATOLOGY_START_YEAR}-{CLIMATOLOGY_END_YEAR}",
        }

    expected = {(month, hour, variable)
                for month in range(1, 13)
                for hour in (0, 12)
                for variable in ("hgt500mb", "tmp850mb")}
    available = {
        (int(month), int(hour), variable)
        for month, hours in result.items()
        for hour, variables in hours.items()
        for variable in variables
    }
    missing = sorted(expected - available)
    if missing:
        preview = ", ".join(f"{m:02d}/{h:02d}Z/{v}" for m, h, v in missing[:10])
        raise ValueError(f"IGRA 1991-2020 climatology is incomplete ({len(missing)} groups): {preview}")
    return {
        "schema": "istanbul-igra-climatology.v1",
        "station_id": STATION_ID,
        "period": f"{CLIMATOLOGY_START_YEAR}-{CLIMATOLOGY_END_YEAR}",
        "grouping": "calendar month and nominal sounding hour (UTC)",
        "groups": result,
    }


def validate_climatology(document: dict) -> bool:
    if document.get("schema") != "istanbul-igra-climatology.v1":
        return False
    groups = document.get("groups")
    if not isinstance(groups, dict):
        return False
    for month in range(1, 13):
        for hour in (0, 12):
            group = groups.get(str(month), {}).get(str(hour), {})
            for variable in ("hgt500mb", "tmp850mb"):
                item = group.get(variable, {})
                if not isinstance(item.get("mean"), (int, float)) or item.get("n", 0) < 30:
                    return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force-climatology", action="store_true")
    args = parser.parse_args()

    CLIMATOLOGY_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    climatology = None
    if CLIMATOLOGY_PATH.exists() and not args.force_climatology:
        try:
            climatology = json.loads(CLIMATOLOGY_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            climatology = None

    if not validate_climatology(climatology or {}):
        print("Building 1991-2020 monthly/hourly climatology from the IGRA period-of-record archive…")
        por_zip, por_last_modified = download_zip(PERIOD_OF_RECORD_URL)
        climatology = build_climatology(parse_zip(por_zip))
        CLIMATOLOGY_PATH.write_text(
            json.dumps(climatology, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        print(f"Climatology built; NOAA POR Last-Modified: {por_last_modified or 'not supplied'}")

    recent_urls = discover_recent_archive_urls()
    recent_soundings_by_id = {}
    archive_modifications = {}
    for recent_url in recent_urls:
        print(f"Downloading NOAA IGRA station archive: {recent_url}")
        recent_zip, last_modified = download_zip(recent_url)
        archive_modifications[recent_url] = last_modified
        for sounding in parse_zip(recent_zip):
            recent_soundings_by_id[sounding["sounding_id"]] = sounding
    recent_soundings = list(recent_soundings_by_id.values())

    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=OBSERVATION_WINDOW_DAYS)
    selected = []
    for sounding in recent_soundings:
        nominal = datetime.fromisoformat(sounding["nominal_time_utc"].replace("Z", "+00:00"))
        if nominal < cutoff or nominal > now + timedelta(hours=3):
            continue
        # Only standard 00Z/12Z launches and true standard pressure levels survive.
        if sounding["nominal_hour_utc"] not in (0, 12):
            continue
        if set(sounding.get("levels", {})).isdisjoint({"hgt500mb", "tmp850mb"}):
            continue
        selected.append(sounding)

    selected.sort(key=lambda item: item["nominal_time_utc"])
    if not selected:
        raise RuntimeError("NOAA IGRA year-to-date file contained no usable Istanbul 00Z/12Z soundings in the last 45 days")

    latest_500 = max(
        (item["levels"]["hgt500mb"]["valid_time_utc"] for item in selected if "hgt500mb" in item["levels"]),
        default=None,
    )
    latest_850 = max(
        (item["levels"]["tmp850mb"]["valid_time_utc"] for item in selected if "tmp850mb" in item["levels"]),
        default=None,
    )

    output = {
        "schema": "istanbul-igra-radiosonde-observations.v1",
        "source": {
            "provider": "NOAA NCEI Integrated Global Radiosonde Archive",
            "version": "IGRA 2.2",
            "station_id": STATION_ID,
            "station_name": STATION_NAME,
            "latitude": STATION_LATITUDE,
            "longitude": STATION_LONGITUDE,
            "elevation_m": STATION_ELEVATION_M,
            "recent_archive_urls": recent_urls,
            "climatology_archive_url": PERIOD_OF_RECORD_URL,
            "time_method": "per-level release time plus elapsed time since launch; release time or nominal hour fallback when elapsed time is missing",
            "quality_control": "IGRA pressure, geopotential-height and temperature flags; missing/removed values -9999/-8888 excluded",
        },
        "generated_at_utc": iso_utc(now),
        "archive_last_modified": archive_modifications,
        "window_days": OBSERVATION_WINDOW_DAYS,
        "sounding_count": len(selected),
        "latest_500hpa_observation_utc": latest_500,
        "latest_850hpa_observation_utc": latest_850,
        "climatology": climatology,
        "soundings": selected,
    }
    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({
        "output": str(OUTPUT_PATH),
        "soundings": len(selected),
        "latest_500hpa": latest_500,
        "latest_850hpa": latest_850,
        "climatology_groups": sum(
            len(variables)
            for hours in climatology["groups"].values()
            for variables in hours.values()
        ),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
