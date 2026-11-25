import math

import numpy as np

ISTANBUL_LAT = 41.014
ISTANBUL_LON = 28.950

# Search circle: 2500 km diameter, not radius.
RADIUS_KM = 1250.0
LOW_HPA = 1013.0
HIGH_HPA = 1023.0

# Bump this whenever the detection logic or its output contract changes.
DETECTOR_VERSION = "2026-11-25-v4"

NEIGHBORHOOD_SCALES = (2, 4, 8)  # 5x5, 9x9 and 17x17 grid cells
MIN_PROMINENCE_HPA = 2.0
MIN_SEPARATION_KM = 350.0
MAX_CENTERS_PER_TYPE = 6


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    y = math.sin(dlon) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def direction(deg):
    names = ["K", "KKD", "KD", "DKD", "D", "DGD", "GD", "GGD",
             "G", "GGB", "GB", "BGB", "B", "BKB", "KB", "KKB"]
    return names[int((deg + 11.25) // 22.5) % 16]


def _is_local_extreme(window, n, value, kind):
    ring = window.copy()
    ring[n, n] = np.nan
    finite_ring = ring[np.isfinite(ring)]
    if finite_ring.size < 8:
        return False, 0.0

    # A 0.05 hPa tolerance handles equal/near-equal GRIB grid values.
    if kind == "low":
        local_extreme = value <= float(np.nanmin(window)) + 0.05
        prominence = float(np.nanmean(finite_ring) - value)
    else:
        local_extreme = value >= float(np.nanmax(window)) - 0.05
        prominence = float(value - np.nanmean(finite_ring))
    return local_extreme and prominence >= MIN_PROMINENCE_HPA, prominence


def detect_centers(values, lats, lons):
    """
    Detect sea-level-pressure extrema at three spatial scales.

    A multi-scale, plateau-tolerant search is used so that broad or slightly
    asymmetric synoptic lows are not discarded by one fixed neighbourhood.
    All candidate centers must remain inside the 1250 km Istanbul search radius.
    """
    v = np.asarray(values, dtype=float)
    la = np.asarray(lats, dtype=float)
    lo = np.asarray(lons, dtype=float)
    if v.shape != (len(la), len(lo)):
        raise ValueError(f"grid shape {v.shape} != ({len(la)},{len(lo)})")

    candidates = []
    for n in NEIGHBORHOOD_SCALES:
        if len(la) <= 2 * n or len(lo) <= 2 * n:
            continue
        for iy in range(n, len(la) - n):
            lat = float(la[iy])
            for ix in range(n, len(lo) - n):
                p = float(v[iy, ix])
                if not math.isfinite(p):
                    continue
                if LOW_HPA < p < HIGH_HPA:
                    continue
                lon = float(lo[ix])
                distance = haversine_km(ISTANBUL_LAT, ISTANBUL_LON, lat, lon)
                if distance > RADIUS_KM:
                    continue

                window = v[iy - n:iy + n + 1, ix - n:ix + n + 1]
                if p <= LOW_HPA:
                    ok, prominence = _is_local_extreme(window, n, p, "low")
                    kind = "low"
                elif p >= HIGH_HPA:
                    ok, prominence = _is_local_extreme(window, n, p, "high")
                    kind = "high"
                else:
                    continue
                if not ok:
                    continue

                candidates.append({
                    "type": kind,
                    "pressure_hpa": round(p, 1),
                    "latitude": round(lat, 3),
                    "longitude": round(lon, 3),
                    "distance_km": round(distance, 1),
                    "prominence_hpa": round(prominence, 2),
                    "detection_scale_cells": n,
                })

    # Remove weak synoptic noise before de-duplication. A real synoptic
    # low must be materially lower than its surrounding pressure field.
    # This deliberately rejects the 1011–1013 hPa "micro-lows" that were
    # flooding the UI while preserving a deep 993 hPa cyclone.
    candidates = [
        c for c in candidates
        if c["type"] != "low" or (
            c["pressure_hpa"] <= LOW_HPA and
            c["prominence_hpa"] >= MIN_PROMINENCE_HPA
        )
    ]

    kept = []
    # Strongest pressure extrema first; use prominence as a tie-breaker.
    candidates.sort(
        key=lambda c: (
            c["type"],
            c["pressure_hpa"] if c["type"] == "low" else -c["pressure_hpa"],
            -c["prominence_hpa"],
        )
    )
    for center in candidates:
        if any(
            center["type"] == other["type"]
            and haversine_km(
                center["latitude"], center["longitude"],
                other["latitude"], other["longitude"]
            ) < MIN_SEPARATION_KM
            for other in kept
        ):
            continue
        bearing = bearing_deg(
            ISTANBUL_LAT, ISTANBUL_LON,
            center["latitude"], center["longitude"]
        )
        center["bearing_deg"] = round(bearing)
        center["direction"] = direction(bearing)
        kept.append(center)

    lows = [c for c in kept if c["type"] == "low"][:MAX_CENTERS_PER_TYPE]
    highs = [c for c in kept if c["type"] == "high"][:MAX_CENTERS_PER_TYPE]
    return lows + highs
