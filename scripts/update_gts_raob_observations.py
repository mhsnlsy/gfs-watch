#!/usr/bin/env python3
"""Build Istanbul radiosonde observations from live NWSTG/GTS TEMP + IGRA fallback.

NWS Telecommunications Gateway fixed-land TEMP/PILOT reports are published on
a rolling FTP feed. FM35 TEMP is decoded and direct 850/500-hPa standard levels
are merged with NOAA IGRA 2.2 for historical coverage and per-level fallback.
"""
from __future__ import annotations

import copy
import io
import json
import math
import os
import re
import time
from datetime import datetime, timedelta, timezone
from ftplib import FTP
from pathlib import Path
from typing import Any, Iterable

FTP_HOST = "tgftp.nws.noaa.gov"
FTP_DIRECTORY = "/SL.us008001/DF.an/DC.vsndn/DS.raobf"
WMO_STATION_ID = "17064"
IGRA_STATION_ID = "TUM00017064"
# Poll a short overlapping window every ten minutes; scan the full 24-hour
# NOAA ring once daily and on manual dispatch to recover late/missed bulletins.
INCREMENTAL_MAX_FILES = 16
INCREMENTAL_MAX_AGE_HOURS = 2
FULL_SCAN_MAX_FILES = 301
FULL_SCAN_MAX_AGE_HOURS = 26
MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_TOTAL_BYTES = 48 * 1024 * 1024
OBSERVATION_WINDOW_DAYS = 45
IGRA_PATH = Path("site/data/igra-observations.json")
OUTPUT_PATH = Path("site/data/radiosonde-observations.json")


def iso_utc(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def as_utc_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        result = value
    elif isinstance(value, str):
        try:
            result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if result.tzinfo is None:
        result = result.replace(tzinfo=timezone.utc)
    return result.astimezone(timezone.utc)


def load_json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def parse_mlsd_time(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        return datetime.strptime(raw[:14], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def parse_list_time(line: str, now: datetime) -> datetime | None:
    """Fallback for FTP servers that do not implement MLSD."""
    fields = line.split()
    if len(fields) < 8:
        return None
    month_name, day_text, clock_or_year = fields[-4], fields[-3], fields[-2]
    try:
        day = int(day_text)
        if ":" in clock_or_year:
            parsed = datetime.strptime(
                f"{month_name} {day:02d} {now.year} {clock_or_year}",
                "%b %d %Y %H:%M",
            ).replace(tzinfo=timezone.utc)
            if parsed > now + timedelta(days=1):
                parsed = parsed.replace(year=now.year - 1)
            return parsed
        return datetime.strptime(
            f"{month_name} {day:02d} {clock_or_year}", "%b %d %Y"
        ).replace(tzinfo=timezone.utc)
    except (ValueError, TypeError):
        return None


def is_feed_filename(name: str) -> bool:
    # The HTTP/FTP listing exposes the collective files as sn.####.txt.
    # The NWS documentation shortens this to sn.nnnn in prose.
    return re.fullmatch(r"sn\.\d{4}(?:\.txt)?", name, flags=re.IGNORECASE) is not None


def list_feed_files(
    ftp: FTP, now: datetime, full_scan: bool = False
) -> list[tuple[str, datetime, int | None]]:
    entries: list[tuple[str, datetime, int | None]] = []
    try:
        for name, facts in ftp.mlsd():
            if not is_feed_filename(name):
                continue
            modified = parse_mlsd_time(facts.get("modify"))
            if modified is None:
                continue
            size = int(facts["size"]) if str(facts["size"]).isdigit() else None
            entries.append((name, modified, size))
    except Exception:
        entries = []
        lines: list[str] = []
        ftp.retrlines("LIST", lines.append)
        for line in lines:
            fields = line.split()
            if not fields or not is_feed_filename(fields[-1]):
                continue
            modified = parse_list_time(line, now)
            if modified is None:
                continue
            size = int(fields[4]) if len(fields) >= 9 and fields[4].isdigit() else None
            entries.append((fields[-1], modified, size))

    entries = [entry for entry in entries if entry[1] <= now + timedelta(minutes=5)]
    entries.sort(key=lambda entry: entry[1])
    max_age_hours = FULL_SCAN_MAX_AGE_HOURS if full_scan else INCREMENTAL_MAX_AGE_HOURS
    max_files = FULL_SCAN_MAX_FILES if full_scan else INCREMENTAL_MAX_FILES
    cutoff = now - timedelta(hours=max_age_hours)
    entries = [entry for entry in entries if entry[1] >= cutoff]
    if not entries:
        mode = "26 saatlik tam" if full_scan else "2 saatlik artımlı"
        raise RuntimeError(f"NWSTG {mode} taramasında uygun sn.#### dosyası bulunamadı")
    return entries[-max_files:]

def fetch_recent_gts_text(now: datetime, full_scan: bool = False) -> tuple[str, dict]:
    blocks: list[str] = []
    total_bytes = 0
    with FTP(FTP_HOST, timeout=30) as ftp:
        ftp.set_pasv(True)
        ftp.login()
        ftp.cwd(FTP_DIRECTORY)
        entries = list_feed_files(ftp, now, full_scan=full_scan)
        for name, _modified, size in entries:
            if size is not None and size > MAX_FILE_BYTES:
                print(f"Skipping oversized NWSTG file {name}: {size} bytes")
                continue
            chunks: list[bytes] = []
            current_size = 0

            def receive(chunk: bytes) -> None:
                nonlocal current_size, total_bytes
                current_size += len(chunk)
                total_bytes += len(chunk)
                if current_size > MAX_FILE_BYTES or total_bytes > MAX_TOTAL_BYTES:
                    raise RuntimeError("NWSTG recent-file download size limit exceeded")
                chunks.append(chunk)

            ftp.retrbinary(f"RETR {name}", receive)
            if chunks:
                blocks.append(b"".join(chunks).decode("latin-1", errors="replace"))
    return "\n".join(blocks), {
        "files_read": len(blocks),
        "downloaded_bytes": total_bytes,
        "scan_mode": "full" if full_scan else "incremental",
    }


def is_derived(level: Any, field: str) -> bool:
    derived = getattr(level, "derived", None)
    if not derived:
        return False
    if isinstance(derived, str):
        values = [part.strip().lower() for part in re.split(r"[,; ]+", derived) if part.strip()]
    else:
        try:
            values = [str(part).strip().lower() for part in derived]
        except TypeError:
            values = [str(derived).strip().lower()]
    return field.lower() in values


def reported_launch_time(sounding: Any, nominal: datetime) -> datetime | None:
    """Read the launch clock from WMO section 31313 (8GGgg), when reported."""
    candidates: list[datetime] = []
    for report in getattr(sounding, "reports", []) or []:
        system = getattr(report, "sounding_system", None)
        raw = getattr(system, "launch_time", None) if system else None
        match = re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", str(raw or ""))
        if not match:
            continue
        hour, minute = int(match.group(1)), int(match.group(2))
        candidate = nominal.replace(hour=hour, minute=minute, second=0, microsecond=0)
        difference = candidate - nominal
        if difference > timedelta(hours=12):
            candidate -= timedelta(days=1)
        elif difference < -timedelta(hours=12):
            candidate += timedelta(days=1)
        candidates.append(candidate)
    if not candidates:
        return None
    return min(candidates, key=lambda value: abs((value - nominal).total_seconds()))


def normalize_decoded_soundings(soundings: Iterable[Any], now: datetime) -> list[dict]:
    rows: dict[str, dict] = {}
    for sounding in soundings:
        station = str(getattr(sounding, "station_id", "")).strip().lstrip("0")
        if station != WMO_STATION_ID.lstrip("0"):
            continue
        nominal = as_utc_datetime(getattr(sounding, "timestamp_utc", None))
        if nominal is None or nominal > now + timedelta(hours=2):
            continue
        if nominal < now - timedelta(days=OBSERVATION_WINDOW_DAYS) or nominal.hour not in (0, 12):
            continue

        launch_time = reported_launch_time(sounding, nominal)
        observed_time = launch_time or nominal
        time_basis = (
            "FM35 TEMP 31313 reported launch time; per-level elapsed time is not encoded"
            if launch_time is not None
            else "FM35 TEMP nominal synoptic time fallback; 31313 launch time unavailable"
        )
        levels: dict[str, dict] = {}
        for level in getattr(sounding, "profile", []) or []:
            try:
                pressure = float(level.pressure_hpa)
            except (AttributeError, TypeError, ValueError):
                continue
            if not math.isfinite(pressure):
                continue
            if abs(pressure - 850.0) < 0.15 and not is_derived(level, "Temp"):
                try:
                    value = float(level.temp_c)
                except (AttributeError, TypeError, ValueError):
                    value = math.nan
                if math.isfinite(value) and -100.0 <= value <= 50.0:
                    levels["tmp850mb"] = {
                        "value": round(value, 2),
                        "valid_time_utc": iso_utc(observed_time),
                        "pressure_hpa": 850,
                        "elapsed_seconds": None,
                        "time_basis": time_basis,
                        "quality_flag": "reported_standard_level",
                        "source": "NWSTG GTS TEMP",
                    }
            if abs(pressure - 850.0) < 0.15:
                for name, attribute, factor, unit_field in (
                    ("wspd850mb", "wind_speed_ms", 3.6, "km/h"),
                    ("wdir850mb", "wind_dir_deg", 1.0, "deg"),
                ):
                    raw_value = getattr(level, attribute, None)
                    if raw_value is None or is_derived(level, attribute):
                        continue
                    value = float(raw_value) * factor
                    if math.isfinite(value) and 0.0 <= value <= 400.0:
                        levels[name] = {
                            "value": round(value, 1),
                            "unit": unit_field,
                            "valid_time_utc": iso_utc(observed_time),
                            "pressure_hpa": 850,
                            "time_basis": time_basis,
                            "quality_flag": "reported_standard_level",
                            "source": "NWSTG GTS TEMP",
                        }
            if abs(pressure - 500.0) < 0.15 and not is_derived(level, "Temp"):
                try:
                    value = float(level.temp_c)
                except (AttributeError, TypeError, ValueError):
                    value = math.nan
                if math.isfinite(value) and -80.0 <= value <= 20.0:
                    levels["tmp500mb"] = {
                        "value": round(value, 2),
                        "valid_time_utc": iso_utc(observed_time),
                        "pressure_hpa": 500,
                        "elapsed_seconds": None,
                        "time_basis": time_basis,
                        "quality_flag": "reported_standard_level",
                        "source": "NWSTG GTS TEMP",
                    }
            if abs(pressure - 500.0) < 0.15 and not is_derived(level, "Height"):
                try:
                    value = float(level.height_m)
                except (AttributeError, TypeError, ValueError):
                    value = math.nan
                if math.isfinite(value) and 3000.0 <= value <= 7000.0:
                    levels["hgt500mb"] = {
                        "value": round(value, 1),
                        "valid_time_utc": iso_utc(observed_time),
                        "pressure_hpa": 500,
                        "elapsed_seconds": None,
                        "time_basis": time_basis,
                        "quality_flag": "reported_standard_level",
                        "source": "NWSTG GTS TEMP",
                    }
        if not levels:
            continue

        sounding_id = f"{IGRA_STATION_ID}-{nominal:%Y%m%d%H}"
        part_names = [
            str(getattr(part, "value"))
            for part in (getattr(sounding, "parts", []) or [])
            if getattr(part, "value", None)
        ]
        rows[sounding_id] = {
            "sounding_id": sounding_id,
            "nominal_time_utc": iso_utc(nominal),
            "nominal_hour_utc": nominal.hour,
            "month_utc": nominal.month,
            "release_time_utc": iso_utc(observed_time),
            "source": "NWSTG GTS TEMP",
            "report_parts": sorted(set(part_names)),
            "levels": levels,
        }
    return list(rows.values())

def decode_gts_text(text: str, now: datetime) -> tuple[list[dict], dict]:
    if not text.strip():
        return [], {
            "decoded_profiles": 0,
            "target_station_profiles": 0,
            "decoded_station_ids_sample": [],
            "raw_target_identifier_mentions": 0,
        }
    from fm35_decoder import decode_soundings

    decoded = list(decode_soundings(io.StringIO(text), reference_time=now))
    station_ids = sorted({
        str(getattr(item, "station_id", "")).strip()
        for item in decoded
        if str(getattr(item, "station_id", "")).strip()
    })
    target_profiles = [
        item for item in decoded
        if str(getattr(item, "station_id", "")).strip().lstrip("0") == WMO_STATION_ID.lstrip("0")
    ]
    rows = normalize_decoded_soundings(decoded, now)
    diagnostics = {
        "decoded_profiles": len(decoded),
        "target_station_profiles": len(target_profiles),
        "decoded_station_ids_sample": station_ids[:20],
        "raw_target_identifier_mentions": text.count(WMO_STATION_ID),
    }
    return rows, diagnostics


def source_rank(level: dict) -> int:
    return 0 if str(level.get("source", "")).startswith("NWSTG GTS") else 1


def combine_soundings(
    gts_rows: Iterable[dict], igra_rows: Iterable[dict], previous_rows: Iterable[dict], now: datetime
) -> list[dict]:
    by_id: dict[str, dict] = {}
    cutoff = now - timedelta(days=OBSERVATION_WINDOW_DAYS)

    def add(row: dict, default_source: str) -> None:
        nominal = as_utc_datetime(row.get("nominal_time_utc"))
        if nominal is None or nominal < cutoff or nominal > now + timedelta(hours=2):
            return
        if nominal.hour not in (0, 12):
            return
        sounding_id = str(row.get("sounding_id") or f"{IGRA_STATION_ID}-{nominal:%Y%m%d%H}")
        target = by_id.setdefault(sounding_id, {
            "sounding_id": sounding_id,
            "nominal_time_utc": iso_utc(nominal),
            "nominal_hour_utc": nominal.hour,
            "month_utc": nominal.month,
            "release_time_utc": row.get("release_time_utc") or iso_utc(nominal),
            "levels": {},
        })
        for variable, incoming in (row.get("levels") or {}).items():
            if variable not in ("hgt500mb", "tmp850mb", "tmp500mb", "wspd850mb", "wdir850mb") or not isinstance(incoming, dict):
                continue
            level = dict(incoming)
            level["source"] = level.get("source") or row.get("source") or default_source
            current = target["levels"].get(variable)
            if current is None or source_rank(level) <= source_rank(current):
                target["levels"][variable] = level
        if row.get("report_parts"):
            target["report_parts"] = row["report_parts"]

    for row in previous_rows:
        if isinstance(row, dict):
            add(row, "NOAA IGRA 2.2")
    for row in igra_rows:
        if isinstance(row, dict):
            add(row, "NOAA IGRA 2.2")
    for row in gts_rows:
        if isinstance(row, dict):
            add(row, "NWSTG GTS TEMP")

    result = []
    for row in by_id.values():
        if row["levels"]:
            sources = {level.get("source") for level in row["levels"].values()}
            row["source"] = next(iter(sources)) if len(sources) == 1 else "NWSTG GTS TEMP + NOAA IGRA 2.2"
            result.append(row)
    return sorted(result, key=lambda item: item["nominal_time_utc"])



def latest_gts_observation_time(soundings: Iterable[dict]) -> str | None:
    values = [
        level.get("valid_time_utc")
        for row in soundings
        for level in (row.get("levels") or {}).values()
        if isinstance(level, dict)
        and str(level.get("source", "")).startswith("NWSTG GTS")
        and as_utc_datetime(level.get("valid_time_utc")) is not None
    ]
    return max(values, key=lambda value: as_utc_datetime(value), default=None)


def gts_feed_status(latest_station_time: str | None, now: datetime, feed_error: str | None) -> str:
    observed = as_utc_datetime(latest_station_time)
    if observed is not None:
        age = now - observed
        if timedelta(minutes=-5) <= age <= timedelta(hours=26):
            return "station_report_found"
    return "feed_unavailable" if feed_error else "feed_available_no_station_report"


def source_counts(soundings: list[dict]) -> dict:
    result = {
        "NWSTG GTS TEMP": {"soundings": 0, "hgt500mb": 0, "tmp850mb": 0},
        "NOAA IGRA 2.2": {"soundings": 0, "hgt500mb": 0, "tmp850mb": 0},
    }
    for sounding in soundings:
        seen_sources = set()
        for variable in ("hgt500mb", "tmp850mb"):
            level = (sounding.get("levels") or {}).get(variable)
            if not level:
                continue
            source = str(level.get("source", "NOAA IGRA 2.2"))
            key = "NWSTG GTS TEMP" if source.startswith("NWSTG GTS") else "NOAA IGRA 2.2"
            result[key][variable] += 1
            seen_sources.add(key)
        for key in seen_sources:
            result[key]["soundings"] += 1
    return result


def latest_level_time(soundings: list[dict], variable: str) -> str | None:
    values = [
        (row.get("levels") or {}).get(variable, {}).get("valid_time_utc")
        for row in soundings
    ]
    valid = [value for value in values if value and as_utc_datetime(value)]
    return max(valid, key=lambda value: as_utc_datetime(value)) if valid else None


def main() -> int:
    now = datetime.now(timezone.utc)
    igra = load_json(IGRA_PATH)
    previous = load_json(OUTPUT_PATH)
    climate = igra.get("climatology") or previous.get("climatology") or {}
    if not isinstance(climate.get("groups"), dict) or not climate["groups"]:
        raise RuntimeError("1991-2020 IGRA climatology is missing; refusing to publish unscored upper-air data")

    previous_rows = previous.get("soundings") if isinstance(previous.get("soundings"), list) else []
    stored_gts = any(
        str(level.get("source", "")).startswith("NWSTG GTS")
        for row in previous_rows
        for level in (row.get("levels") or {}).values()
        if isinstance(level, dict)
    )
    requested_full_scan = os.environ.get("NWSTG_FULL_SCAN", "").strip().lower() in ("1", "true", "yes")
    full_scan = requested_full_scan or not stored_gts
    print("NWSTG scan mode:", "full 24-hour ring" if full_scan else "incremental 80-minute overlap")

    feed_error = None
    feed_meta: dict = {
        "files_read": 0, "downloaded_bytes": 0, "decoded_profiles": 0,
        "target_station_profiles": 0, "decoded_station_ids_sample": [],
        "raw_target_identifier_mentions": 0,
        "scan_mode": "full" if full_scan else "incremental",
    }
    gts_rows: list[dict] = []
    try:
        # NOAA's FTP gateway resets connections now and then; try three times.
        for attempt in range(3):
            try:
                raw, feed_meta = fetch_recent_gts_text(now, full_scan=full_scan)
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(20)
        gts_rows, decode_meta = decode_gts_text(raw, now)
        feed_meta.update(decode_meta)
        print("NWSTG decoder diagnostics:", json.dumps(feed_meta, ensure_ascii=False))
        for row in gts_rows:
            print("NWSTG Istanbul sounding:", json.dumps({
                "sounding_id": row["sounding_id"],
                "nominal_time_utc": row["nominal_time_utc"],
                "levels": row["levels"],
            }, ensure_ascii=False))
    except Exception as exc:
        feed_error = f"{type(exc).__name__}: {str(exc)[:220]}"
        print(f"::warning::NWSTG/GTS feed unavailable; keeping IGRA fallback: {feed_error}")

    igra_rows = igra.get("soundings") if isinstance(igra.get("soundings"), list) else []
    soundings = combine_soundings(gts_rows, igra_rows, previous_rows, now)
    if not soundings:
        raise RuntimeError("No valid Istanbul 00Z/12Z radiosonde observations from GTS or IGRA")

    # Preserve the latest GTS report already archived, even when this short
    # incremental poll contains no new Istanbul report.
    gts_latest = latest_gts_observation_time(soundings)
    status = gts_feed_status(gts_latest, now, feed_error)
    live_feed = {
        "provider": "NOAA NWS Telecommunications Gateway (NWSTG)",
        "feed": "GTS fixed-land radiosonde TEMP (FM35)",
        "directory": FTP_DIRECTORY,
        "status": status,
        "last_station_report_time_utc": gts_latest,
        # Avoid publishing changing low-level exception text on every poll.
        "error": "NWSTG FTP feed temporarily unavailable" if status == "feed_unavailable" else None,
    }
    output = {
        "schema": "istanbul-radiosonde-observations.v1",
        "source": {
            "provider": "NOAA NWSTG / GTS + NOAA NCEI IGRA",
            "version": "NWSTG GTS FM35 TEMP + IGRA 2.2",
            "station_id": IGRA_STATION_ID,
            "wmo_station_id": WMO_STATION_ID,
            "station_name": "ISTANBUL BOLGE",
            "latitude": 40.9113,
            "longitude": 29.1558,
            "elevation_m": 18.0,
            "primary": "NWSTG GTS fixed-land radiosonde TEMP feed",
            "fallback": "NOAA NCEI IGRA 2.2; includes BUFR-based gap filling",
            "climatology": "NOAA IGRA period-of-record 1991-2020",
            "source_priority": ["NWSTG GTS TEMP", "NOAA IGRA 2.2"],
            "time_method": "GTS TEMP launch time for mandatory levels; IGRA per-level elapsed time when available",
            "quality_control": "GTS: reported standard levels only, reject derived fields and apply physical bounds; IGRA: NOAA QC flags and missing-value checks",
        },
        "generated_at_utc": iso_utc(now),
        "window_days": OBSERVATION_WINDOW_DAYS,
        "sounding_count": len(soundings),
        "latest_500hpa_observation_utc": latest_level_time(soundings, "hgt500mb"),
        "latest_850hpa_observation_utc": latest_level_time(soundings, "tmp850mb"),
        "live_feed": live_feed,
        "source_counts": source_counts(soundings),
        "climatology": climate,
        "soundings": soundings,
    }

    # Do not commit/deploy every ten minutes if the station data has not changed.
    if previous:
        old = copy.deepcopy(previous)
        new = copy.deepcopy(output)
        old.pop("generated_at_utc", None)
        new.pop("generated_at_utc", None)
        if old == new:
            output = previous
        else:
            output["generated_at_utc"] = iso_utc(now)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({
        "output": str(OUTPUT_PATH),
        "soundings": output["sounding_count"],
        "latest_500hpa": output["latest_500hpa_observation_utc"],
        "latest_850hpa": output["latest_850hpa_observation_utc"],
        "gts_rows_this_poll": len(gts_rows),
        "source_counts": output["source_counts"],
        "live_feed_status": output["live_feed"]["status"],
        "generated_at_utc": output["generated_at_utc"],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
