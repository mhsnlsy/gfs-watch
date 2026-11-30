import math

import numpy as np

ISTANBUL_LAT = 41.014
ISTANBUL_LON = 28.950

# Search circle: 1500 km radius (3000 km diameter).
RADIUS_KM = 1500.0
CENTER_SEARCH_BUFFER_KM = 500.0
CENTER_SCAN_RADIUS_KM = RADIUS_KM + CENTER_SEARCH_BUFFER_KM
LOW_HPA = 1013.0
HIGH_HPA = 1023.0

# Bump this whenever the detection logic or its output contract changes.
DETECTOR_VERSION = "2026-11-30-v8"

NEIGHBORHOOD_SCALES = (2, 4, 8)  # 5x5, 9x9 and 17x17 grid cells
MIN_PROMINENCE_HPA = 2.0
MIN_SEPARATION_KM = 350.0
MAX_CENTERS_PER_TYPE = 6

# Broader basin envelope: Black Sea cyclones can be 1010-1013 hPa
# while still having a meaningful pressure contrast.
LOW_BASIN_THRESHOLD_HPA = 1013.0
LOW_BASIN_MIN_GRIDPOINTS = 5
LOW_BASIN_MIN_PROMINENCE_HPA = 1.5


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



def detect_low_pressure_areas(values, lats, lons, threshold_hpa=LOW_BASIN_THRESHOLD_HPA, min_gridpoints=LOW_BASIN_MIN_GRIDPOINTS):
    """
    Detect connected synoptic lows whose pressure field intersects the
    1500 km Istanbul area. The 500 km outer buffer locates the actual centre
    when it sits just outside the reporting circle.
    """
    v = np.asarray(values, dtype=float)
    la = np.asarray(lats, dtype=float)
    lo = np.asarray(lons, dtype=float)
    lat_grid = np.broadcast_to(la[:, None], v.shape)
    lon_grid = np.broadcast_to(lo[None, :], v.shape)

    lat1 = math.radians(ISTANBUL_LAT)
    lat2 = np.radians(lat_grid)
    dlat = lat2 - lat1
    dlon = np.radians(lon_grid - ISTANBUL_LON)
    a = np.sin(dlat / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin(dlon / 2) ** 2
    distances = 2 * 6371.0088 * np.arcsin(np.sqrt(np.clip(a, 0, 1)))

    finite = np.isfinite(v)
    inside_scan = (distances <= CENTER_SCAN_RADIUS_KM) & finite
    mask = inside_scan & (v <= float(threshold_hpa))
    visited = np.zeros(v.shape, dtype=bool)
    rows, cols = v.shape
    basins = []

    for start_i, start_j in np.argwhere(mask):
        if visited[start_i, start_j]:
            continue
        stack = [(int(start_i), int(start_j))]
        visited[start_i, start_j] = True
        component = []
        while stack:
            i, j = stack.pop()
            component.append((i, j))
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    if di == 0 and dj == 0:
                        continue
                    ni, nj = i + di, j + dj
                    if 0 <= ni < rows and 0 <= nj < cols and mask[ni, nj] and not visited[ni, nj]:
                        visited[ni, nj] = True
                        stack.append((ni, nj))

        if len(component) < min_gridpoints:
            continue

        component_distances = [float(distances[i, j]) for i, j in component]
        intersects_core = any(distance <= RADIUS_KM for distance in component_distances)
        if not intersects_core:
            continue

        min_i, min_j = min(component, key=lambda ij: float(v[ij[0], ij[1]]))
        minimum = float(v[min_i, min_j])
        center_distance = float(distances[min_i, min_j])
        center_inside_core = center_distance <= RADIUS_KM
        component_set = set(component)

        # Estimate prominence around the complete basin, not the clipped
        # 1500 km portion, so the true minimum can be retained.
        ring_values = []
        for i, j in component:
            for di in range(-2, 3):
                for dj in range(-2, 3):
                    if max(abs(di), abs(dj)) < 2:
                        continue
                    ni, nj = i + di, j + dj
                    if 0 <= ni < rows and 0 <= nj < cols and (ni, nj) not in component_set:
                        p = float(v[ni, nj])
                        if math.isfinite(p):
                            ring_values.append(p)
        prominence = float(np.median(ring_values) - minimum) if ring_values else 0.0

        # Reject broad background pressure while allowing a genuine
        # 1010-1013 hPa cyclone to survive the basin threshold.
        if prominence < LOW_BASIN_MIN_PROMINENCE_HPA:
            continue

        touches_scan_boundary = any(
            distance >= CENTER_SCAN_RADIUS_KM - 35.0 for distance in component_distances
        ) or any(i <= 1 or j <= 1 or i >= rows - 2 or j >= cols - 2 for i, j in component)

        lat = float(la[min_i])
        lon = float(lo[min_j])
        bearing = bearing_deg(ISTANBUL_LAT, ISTANBUL_LON, lat, lon)
        basins.append({
            "type": "low",
            "classification": "low_pressure_area",
            "detection_method": "connected_pressure_basin_with_outer_buffer",
            "pressure_hpa": round(minimum, 1),
            "latitude": round(lat, 3),
            "longitude": round(lon, 3),
            "distance_km": round(center_distance, 1),
            "prominence_hpa": round(prominence, 2),
            "gridpoint_count": len(component),
            "center_within_search_radius": bool(center_inside_core),
            "intersects_search_radius": True,
            "scan_radius_km": CENTER_SCAN_RADIUS_KM,
            "touches_search_boundary": bool(not center_inside_core or touches_scan_boundary),
            "center_confirmation": (
                "confirmed_inside_search_radius" if center_inside_core and not touches_scan_boundary
                else "center_outside_radius_pressure_area_intersects"
                if not center_inside_core and not touches_scan_boundary
                else "possible_outside_scan_buffer"
            ),
            "bearing_deg": round(bearing),
            "direction": direction(bearing),
        })

    # Adjacent grid minima belonging to one coherent basin remain one system.
    basins.sort(key=lambda item: (item["pressure_hpa"], -item["prominence_hpa"], -item["gridpoint_count"]))

    deduped = []
    for basin in basins:
        if any(
            haversine_km(
                basin["latitude"], basin["longitude"],
                other["latitude"], other["longitude"]
            ) < MIN_SEPARATION_KM
            for other in deduped
        ):
            continue
        deduped.append(basin)
        if len(deduped) >= 3:
            break
    return deduped
def detect_centers(values, lats, lons):
    """
    Detect sea-level-pressure extrema at three spatial scales.

    A multi-scale, plateau-tolerant search is used so that broad or slightly
    asymmetric synoptic lows are not discarded by one fixed neighbourhood.
    All candidate centers must remain inside the 1500 km Istanbul search radius.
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
