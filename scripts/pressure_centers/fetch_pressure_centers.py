#!/usr/bin/env python3
import json
import math
import os
import tempfile
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from analyze_grib2 import analyze_file
from detector import DETECTOR_VERSION, RADIUS_KM

BASE = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl"
LEFT_LON, RIGHT_LON = 0, 60
BOTTOM_LAT, TOP_LAT = 20, 66
FORECAST_HOURS = list(range(0, 121, 6))
TRACKING_VERSION = "2026-11-25-track-v3"
MAX_TRACK_SPEED_KMH = 85.0
MAX_TRACK_STEP_DISTANCE_KM = 500.0


def candidate_cycles(now):
    cycle_hour = (now.hour // 6) * 6
    base = now.replace(hour=cycle_hour, minute=0, second=0, microsecond=0)
    return [base - timedelta(hours=6 * i) for i in range(5)]


def build_url(cycle, forecast_hour):
    day = cycle.strftime("%Y%m%d")
    hh = cycle.strftime("%H")
    params = {
        "file": f"gfs.t{hh}z.pgrb2.0p25.f{forecast_hour:03d}",
        "var_PRMSL": "on",
        "var_UGRD": "on",
        "var_VGRD": "on",
        "lev_10_m_above_ground": "on",
        "lev_mean_sea_level": "on",
        "subregion": "",
        "leftlon": LEFT_LON,
        "rightlon": RIGHT_LON,
        "toplat": TOP_LAT,
        "bottomlat": BOTTOM_LAT,
        "dir": f"/gfs.{day}/{hh}/atmos",
    }
    return BASE + "?" + urllib.parse.urlencode(params)


def download(url, path):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "istanbulunhavasi-gfs-pressure-centers/2.0",
            "Accept": "application/octet-stream",
        },
    )
    with urllib.request.urlopen(request, timeout=180) as response, open(path, "wb") as out:
        total = 0
        first = response.read(16)
        if not first.startswith(b"GRIB"):
            raise RuntimeError("NOMADS did not return GRIB2 data")
        out.write(first)
        total = len(first)
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
            total += len(chunk)
    if total < 1024:
        raise RuntimeError(f"GRIB2 response too small: {total} bytes")
    return total


def analyze_cycle(cycle):
    steps = []
    total_bytes = 0
    for forecast_hour in FORECAST_HOURS:
        url = build_url(cycle, forecast_hour)
        with tempfile.NamedTemporaryFile(suffix=".grib2", delete=False) as tmp:
            path = tmp.name
        try:
            size = download(url, path)
            result = analyze_file(path)
            valid_time = cycle + timedelta(hours=forecast_hour)
            steps.append({
                "forecast_hour": forecast_hour,
                "valid_time_utc": valid_time.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "centers": result["analysis"]["centers"],
                "diagnostic_windy_target": result["diagnostic_windy_target"],
                "regional_audit": result["regional_audit"],
                "grid": result["grid"],
                "download_bytes": size,
            })
            total_bytes += size
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass

    first = steps[0]
    tracks = build_tracks(steps)
    return {
        "status": "ok",
        "source": "NOAA GFS 0.25° GRIB2 · NOMADS",
        "detector_version": DETECTOR_VERSION,
        "tracking_version": TRACKING_VERSION,
        "analysis": {
            "center_latitude": 41.014,
            "center_longitude": 28.950,
            "diameter_km": int(RADIUS_KM * 2),
            "radius_km": RADIUS_KM,
            "thresholds": {"low_hpa": 1013, "high_hpa": 1023},
            "centers": first["centers"],
        },
        "grid": first["grid"],
        "diagnostic_windy_target": first["diagnostic_windy_target"],
        "regional_audit": first["regional_audit"],
        "forecast_steps": steps,
        "cycle_utc": cycle.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "forecast_hour": 0,
        "forecast_max_hour": 120,
        "forecast_interval_hours": 6,
        "tracks": tracks,
        "checkpoint_hours": [0, 12, 24, 48, 72, 96, 120],
        "download_bytes": total_bytes,
        "download_url": build_url(cycle, 0),
    }


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def bearing_deg(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def direction(deg):
    names = ["K", "KKD", "KD", "DKD", "D", "DGD", "GD", "GGD", "G", "GGB", "GB", "BGB", "B", "BKB", "KB", "KKB"]
    return names[round(deg / 22.5) % 16]


def build_tracks(steps):
    """
    Track each pressure centre only across consecutive six-hour GFS steps.

    Associations are one-to-one and globally distance-ranked for each step.
    A missing step ends a track; it is never reconnected to a later, possibly
    unrelated cyclone. The conservative movement gate intentionally prefers
    starting a new track over merging two different systems.
    """
    tracks = []
    next_id_by_type = {}
    previous_step_hour = None

    for step in steps:
        current_hour = int(step["forecast_hour"])
        candidates = list(step.get("centers", []))
        matched_track_indexes = set()
        matched_candidate_indexes = set()

        interval_hours = (
            current_hour - previous_step_hour
            if previous_step_hour is not None
            else None
        )

        # Never bridge a missing forecast step. The input is expected to be
        # six-hourly; an unexpected interval also starts fresh identities.
        if interval_hours == 6:
            max_distance_km = min(
                MAX_TRACK_STEP_DISTANCE_KM,
                MAX_TRACK_SPEED_KMH * interval_hours,
            )
            possible_matches = []

            for track_index, track in enumerate(tracks):
                if not track["points"] or track["type"] is None:
                    continue
                last = track["points"][-1]
                if int(last["forecast_hour"]) != previous_step_hour:
                    continue

                for candidate_index, candidate in enumerate(candidates):
                    if candidate.get("type") != track["type"]:
                        continue
                    distance = haversine_km(
                        float(last["latitude"]),
                        float(last["longitude"]),
                        float(candidate["latitude"]),
                        float(candidate["longitude"]),
                    )
                    if distance > max_distance_km:
                        continue

                    pressure_delta = abs(
                        float(last["pressure_hpa"]) - float(candidate["pressure_hpa"])
                    )
                    # Distance remains the primary signal. Pressure continuity
                    # only breaks close spatial ties between possible systems.
                    cost = distance + min(pressure_delta, 15.0) * 4.0
                    possible_matches.append(
                        (cost, distance, pressure_delta, track_index, candidate_index)
                    )

            # Global one-to-one assignment prevents an early track in list order
            # from stealing the best candidate from a better-matching track.
            possible_matches.sort()
            for _, _, _, track_index, candidate_index in possible_matches:
                if track_index in matched_track_indexes or candidate_index in matched_candidate_indexes:
                    continue

                track = tracks[track_index]
                candidate = candidates[candidate_index]
                matched_track_indexes.add(track_index)
                matched_candidate_indexes.add(candidate_index)
                track["points"].append({
                    "forecast_hour": current_hour,
                    "valid_time_utc": step["valid_time_utc"],
                    "pressure_hpa": float(candidate["pressure_hpa"]),
                    "latitude": float(candidate["latitude"]),
                    "longitude": float(candidate["longitude"]),
                    "classification": candidate.get("classification"),
                })

        # Every unmatched centre starts a new independent system identity.
        for candidate_index, candidate in enumerate(candidates):
            if candidate_index in matched_candidate_indexes:
                continue
            kind = str(candidate.get("type") or "center")
            next_id_by_type[kind] = next_id_by_type.get(kind, 0) + 1
            tracks.append({
                "id": f"{kind}-{next_id_by_type[kind]}",
                "type": candidate.get("type"),
                "points": [{
                    "forecast_hour": current_hour,
                    "valid_time_utc": step["valid_time_utc"],
                    "pressure_hpa": float(candidate["pressure_hpa"]),
                    "latitude": float(candidate["latitude"]),
                    "longitude": float(candidate["longitude"]),
                    "classification": candidate.get("classification"),
                }],
            })

        previous_step_hour = current_hour

    enriched = []
    tendency_threshold_hpa = 1.0

    for track in tracks:
        points = track["points"]

        # Each valid time gets its own state. Sub-threshold fluctuations do not
        # erase a meaningful adjacent trend; a single isolated point is marked
        # as insufficient data rather than falsely called stable.
        for index, point in enumerate(points):
            if len(points) == 1:
                point["lifecycle"] = "veri yetersiz"
                continue

            current = float(point["pressure_hpa"])
            previous = (
                float(points[index - 1]["pressure_hpa"]) if index > 0 else None
            )
            following = (
                float(points[index + 1]["pressure_hpa"])
                if index + 1 < len(points)
                else None
            )
            prev_delta = current - previous if previous is not None else None
            next_delta = following - current if following is not None else None

            if track["type"] == "low":
                # A pressure minimum marks a mature cyclone; otherwise pressure
                # falling/rising means strengthening/weakening respectively.
                if (
                    prev_delta is not None
                    and next_delta is not None
                    and prev_delta <= -tendency_threshold_hpa
                    and next_delta >= tendency_threshold_hpa
                ):
                    lifecycle = "olgunlaşıyor"
                elif next_delta is not None and next_delta <= -tendency_threshold_hpa:
                    lifecycle = "güçleniyor"
                elif prev_delta is not None and prev_delta >= tendency_threshold_hpa:
                    lifecycle = "zayıflıyor"
                elif next_delta is not None and next_delta >= tendency_threshold_hpa:
                    lifecycle = "zayıflıyor"
                elif prev_delta is not None and prev_delta <= -tendency_threshold_hpa:
                    lifecycle = "güçleniyor"
                else:
                    lifecycle = "sabit"
            else:
                if (
                    prev_delta is not None
                    and next_delta is not None
                    and prev_delta >= tendency_threshold_hpa
                    and next_delta <= -tendency_threshold_hpa
                ):
                    lifecycle = "olgunlaşıyor"
                elif next_delta is not None and next_delta >= tendency_threshold_hpa:
                    lifecycle = "güçleniyor"
                elif prev_delta is not None and prev_delta <= -tendency_threshold_hpa:
                    lifecycle = "zayıflıyor"
                elif next_delta is not None and next_delta <= -tendency_threshold_hpa:
                    lifecycle = "zayıflıyor"
                elif prev_delta is not None and prev_delta >= tendency_threshold_hpa:
                    lifecycle = "güçleniyor"
                else:
                    lifecycle = "sabit"

            point["lifecycle"] = lifecycle

        first, last = points[0], points[-1]
        move = haversine_km(
            first["latitude"], first["longitude"],
            last["latitude"], last["longitude"],
        )
        bearing = bearing_deg(
            first["latitude"], first["longitude"],
            last["latitude"], last["longitude"],
        )
        pressures = [float(point["pressure_hpa"]) for point in points]

        if len(points) == 1:
            track_lifecycle = "veri yetersiz"
            peak_point = first
        else:
            peak_index = (
                min(range(len(points)), key=lambda i: pressures[i])
                if track["type"] == "low"
                else max(range(len(points)), key=lambda i: pressures[i])
            )
            peak_point = points[peak_index]
            start_pressure = pressures[0]
            end_pressure = pressures[-1]
            peak_pressure = pressures[peak_index]

            if track["type"] == "low":
                if peak_index == 0:
                    track_lifecycle = (
                        "zayıflıyor"
                        if end_pressure >= start_pressure + 2
                        else "aktif"
                    )
                elif peak_index == len(points) - 1 and peak_pressure <= start_pressure - 2:
                    track_lifecycle = "derinleşiyor"
                elif 0 < peak_index < len(points) - 1:
                    before = pressures[peak_index - 1]
                    after = pressures[peak_index + 1]
                    track_lifecycle = (
                        "olgunlaşıyor"
                        if after > peak_pressure + 1 and before > peak_pressure + 1
                        else "aktif"
                    )
                else:
                    track_lifecycle = "sabit"
            else:
                if peak_index == 0:
                    track_lifecycle = (
                        "zayıflıyor"
                        if end_pressure <= start_pressure - 2
                        else "aktif"
                    )
                elif peak_index == len(points) - 1 and peak_pressure >= start_pressure + 2:
                    track_lifecycle = "güçleniyor"
                elif 0 < peak_index < len(points) - 1:
                    before = pressures[peak_index - 1]
                    after = pressures[peak_index + 1]
                    track_lifecycle = (
                        "olgunlaşıyor"
                        if after < peak_pressure - 1 and before < peak_pressure - 1
                        else "aktif"
                    )
                else:
                    track_lifecycle = "sabit"

        track.update({
            "movement_km": round(move, 1),
            "movement_bearing_deg": round(bearing, 0),
            "movement_direction": direction(bearing),
            "pressure_change_hpa": round(pressures[-1] - pressures[0], 1),
            "min_pressure_hpa": round(min(pressures), 1),
            "max_pressure_hpa": round(max(pressures), 1),
            "lifecycle": track_lifecycle,
            "peak_forecast_hour": int(peak_point["forecast_hour"]),
        })
        enriched.append(track)

    return enriched

def main():
    errors = []
    state_path = Path(__file__).resolve().parents[2] / "site" / "data" / "gfs-pressure-centers.json"
    current_cycle = candidate_cycles(datetime.now(timezone.utc))[0]
    if state_path.exists():
        try:
            existing = json.loads(state_path.read_text(encoding="utf-8"))
            if existing.get("status") == "ok" and existing.get("detector_version") == DETECTOR_VERSION and existing.get("cycle_utc") == current_cycle.strftime("%Y-%m-%dT%H:%M:%SZ") and len(existing.get("forecast_steps", [])) == len(FORECAST_HOURS) and "diagnostic_windy_target" in existing and "regional_audit" in existing and existing.get("tracking_version") == TRACKING_VERSION and all(point.get("lifecycle") is not None for track in existing.get("tracks", []) for point in track.get("points", [])):
                print(json.dumps(existing, ensure_ascii=False, indent=2))
                return
        except Exception:
            pass
    for cycle in candidate_cycles(datetime.now(timezone.utc)):
        try:
            result = analyze_cycle(cycle)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return
        except Exception as exc:
            errors.append(f"{cycle:%Y-%m-%d %H}Z: {exc}")

    raise RuntimeError(
        "No recent complete GFS 0-120h GRIB2 cycle succeeded: " + " | ".join(errors)
    )


if __name__ == "__main__":
    main()
