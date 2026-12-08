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
DETECTOR_VERSION = "2026-12-08-v15-cyclone-pressure-ceiling"

NEIGHBORHOOD_SCALES = (1, 2, 4, 6, 8)  # 3x3, 5x5, 9x9, 13x13 and 17x17
MIN_PROMINENCE_HPA = 2.0
MIN_SEPARATION_KM = 350.0

# Black Sea special detection envelope: the Black Sea spans about
# 40.5–48.5 N, 27–42.5 E and supports shallow lows that a generic
# 1013 hPa basin threshold can miss.
BLACK_SEA_LAT_MIN = 40.5
BLACK_SEA_LAT_MAX = 48.5
BLACK_SEA_LON_MIN = 27.0
BLACK_SEA_LON_MAX = 42.5
BLACK_SEA_LOW_THRESHOLD_HPA = 1015.0
BLACK_SEA_MIN_GRIDPOINTS = 3
BLACK_SEA_MIN_PROMINENCE_HPA = 0.75
BLACK_SEA_MIN_CYCLONIC_VORTICITY_S1 = 2.0e-5
BLACK_SEA_MIN_CYCLONIC_TANGENTIAL_WIND_MS = 2.0
BLACK_SEA_MIN_CYCLONE_PRESSURE_PROMINENCE_HPA = 0.25

# Broader basin envelope: Black Sea cyclones can be 1010-1013 hPa
# while still having a meaningful pressure contrast.
LOW_BASIN_THRESHOLD_HPA = 1013.0
LOW_BASIN_MIN_GRIDPOINTS = 5
LOW_BASIN_MIN_PROMINENCE_HPA = 1.5

# Northern Hemisphere cyclone confirmation from the 10 m surface-wind field.
MIN_CYCLONIC_VORTICITY_S1 = 3.5e-5
MIN_CYCLONIC_TANGENTIAL_WIND_MS = 3.0
MIN_CYCLONE_PRESSURE_PROMINENCE_HPA = 0.5

# A small 10 m wind vortex embedded in a ridge (for example a 1023 hPa "low"
# over Libya) is not a cyclone. Wind-confirmed cyclones must sit in a real
# MSLP depression; the shallow Black Sea lows seen so far are 1016-1019 hPa.
MAX_WIND_CONFIRMED_CYCLONE_HPA = 1020.0


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def deduplicate_center_candidates(candidates, min_separation_km=MIN_SEPARATION_KM):
    """Keep one pressure centre per nearby physical system, without a global count cap."""
    kept = []
    for center in candidates:
        if any(
            center.get("type") == other.get("type")
            and haversine_km(
                float(center["latitude"]), float(center["longitude"]),
                float(other["latitude"]), float(other["longitude"]),
            ) < float(min_separation_km)
            for other in kept
        ):
            continue
        kept.append(center)
    return kept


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


def is_black_sea(lat, lon):
    return (
        BLACK_SEA_LAT_MIN <= float(lat) <= BLACK_SEA_LAT_MAX
        and BLACK_SEA_LON_MIN <= float(lon) <= BLACK_SEA_LON_MAX
    )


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



def detect_low_pressure_areas(values, lats, lons, threshold_hpa=LOW_BASIN_THRESHOLD_HPA, min_gridpoints=LOW_BASIN_MIN_GRIDPOINTS, min_prominence_hpa=LOW_BASIN_MIN_PROMINENCE_HPA):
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
        if prominence < float(min_prominence_hpa):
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

    return deduplicate_center_candidates(basins)

def detect_black_sea_low_pressure_areas(values, lats, lons):
    """Run the connected-basin detector on a Black Sea-only masked pressure field."""
    v = np.asarray(values, dtype=float)
    la = np.asarray(lats, dtype=float)
    lo = np.asarray(lons, dtype=float)
    if v.shape != (len(la), len(lo)):
        raise ValueError(f"grid shape {v.shape} != ({len(la)},{len(lo)})")

    lat_grid = np.broadcast_to(la[:, None], v.shape)
    lon_grid = np.broadcast_to(lo[None, :], v.shape)
    black_sea_mask = (
        (lat_grid >= BLACK_SEA_LAT_MIN)
        & (lat_grid <= BLACK_SEA_LAT_MAX)
        & (lon_grid >= BLACK_SEA_LON_MIN)
        & (lon_grid <= BLACK_SEA_LON_MAX)
    )
    regional_values = np.where(black_sea_mask, v, np.nan)
    basins = detect_low_pressure_areas(
        regional_values,
        la,
        lo,
        threshold_hpa=BLACK_SEA_LOW_THRESHOLD_HPA,
        min_gridpoints=BLACK_SEA_MIN_GRIDPOINTS,
        min_prominence_hpa=BLACK_SEA_MIN_PROMINENCE_HPA,
    )
    for basin in basins:
        basin["classification"] = "black_sea_shallow_low"
        basin["detection_method"] = "black_sea_regional_pressure_basin"
    return basins


def relative_vorticity_10m(u10m, v10m, lats, lons):
    """Calculate 10 m relative vorticity on a regular lat/lon grid."""
    u = np.asarray(u10m, dtype=float)
    v = np.asarray(v10m, dtype=float)
    la = np.asarray(lats, dtype=float)
    lo = np.asarray(lons, dtype=float)
    if u.shape != v.shape or u.shape != (len(la), len(lo)):
        raise ValueError("10 m surface-wind fields do not match the pressure grid")
    if len(la) < 3 or len(lo) < 3:
        raise ValueError("10 m wind grid is too small for vorticity")
    radius = 6371008.8
    y = radius * np.radians(la)
    du_dy = np.gradient(u, y, axis=0, edge_order=2)
    zeta = np.full(u.shape, np.nan, dtype=float)
    for i, lat in enumerate(la):
        x = radius * math.cos(math.radians(float(lat))) * np.radians(lo)
        zeta[i, :] = np.gradient(v[i, :], x, edge_order=2) - du_dy[i, :]
    zeta[:2, :] = np.nan
    zeta[-2:, :] = np.nan
    zeta[:, :2] = np.nan
    zeta[:, -2:] = np.nan
    return zeta


def detect_surface_cyclonic_vortices(pressure, zeta, u10m, v10m, lats, lons):
    """Confirm NH cyclones with vorticity, counter-clockwise wind and MSLP dip."""
    p = np.asarray(pressure, dtype=float)
    vort = np.asarray(zeta, dtype=float)
    u = np.asarray(u10m, dtype=float)
    v = np.asarray(v10m, dtype=float)
    la = np.asarray(lats, dtype=float)
    lo = np.asarray(lons, dtype=float)
    shape = (len(la), len(lo))
    if any(field.shape != shape for field in (p, vort, u, v)):
        raise ValueError("Pressure, vorticity and wind fields must share one grid")

    earth = 6371008.8
    meters_per_degree = earth * math.pi / 180.0
    scale = 3
    rows, cols = p.shape
    candidates = []
    for i in range(scale, rows - scale):
        lat0 = float(la[i])
        # The search radius and grid spacing are both expressed in metres.
        # This keeps the 150–350 km pressure ring inside the sampled window.
        di = int(math.ceil(350_000.0 / (meters_per_degree * 0.25))) + 2
        dj = int(math.ceil(350_000.0 / (
            meters_per_degree * max(0.2, math.cos(math.radians(lat0))) * 0.25
        ))) + 2
        for j in range(scale, cols - scale):
            peak = float(vort[i, j])
            lon0 = float(lo[j])
            black_sea_candidate = is_black_sea(lat0, lon0)
            min_vorticity = (
                BLACK_SEA_MIN_CYCLONIC_VORTICITY_S1
                if black_sea_candidate else MIN_CYCLONIC_VORTICITY_S1
            )
            if not math.isfinite(peak) or peak < min_vorticity:
                continue
            if haversine_km(ISTANBUL_LAT, ISTANBUL_LON, lat0, lon0) > RADIUS_KM:
                continue

            window = vort[i-scale:i+scale+1, j-scale:j+scale+1].copy()
            if np.isfinite(window).sum() < 8:
                continue
            window[scale, scale] = np.nan
            if peak < float(np.nanmax(window)) - 1e-10:
                continue
            vort_prominence = peak - float(np.nanmedian(window))
            # Broad 10 m cyclonic circulations can have a shallow local
            # vorticity gradient on the 0.25-degree grid; absolute vorticity,
            # the closed MSLP depression and ring-mean cyclonic wind still gate.
            if vort_prominence < 1e-7:
                continue

            i0, i1 = max(0, i-di), min(rows, i+di+1)
            j0, j1 = max(0, j-dj), min(cols, j+dj+1)
            sub_lats, sub_lons = la[i0:i1], lo[j0:j1]
            dx = earth * math.cos(math.radians(lat0)) * np.radians(sub_lons[None, :] - lon0)
            dy = earth * np.radians(sub_lats[:, None] - lat0)
            radius_km = np.hypot(dx, dy) / 1000.0
            patch = p[i0:i1, j0:j1]
            pressure_ring = (
                (radius_km >= (100.0 if black_sea_candidate else 150.0))
                & (radius_km <= (300.0 if black_sea_candidate else 350.0))
                & np.isfinite(patch)
            )
            if np.count_nonzero(pressure_ring) < 20:
                continue
            ring_median = float(np.nanmedian(patch[pressure_ring]))

            local = p[i-2:i+3, j-2:j+3]
            if not np.isfinite(local).any():
                continue
            flat = int(np.nanargmin(local))
            mi, mj = np.unravel_index(flat, local.shape)
            mi += i-2
            mj += j-2
            pmin = float(p[mi, mj])
            if pmin > MAX_WIND_CONFIRMED_CYCLONE_HPA:
                continue
            offset = haversine_km(lat0, lon0, float(la[mi]), float(lo[mj]))
            if offset > 120.0:
                continue
            pressure_prominence = ring_median - pmin
            min_pressure_prominence = (
                BLACK_SEA_MIN_CYCLONE_PRESSURE_PROMINENCE_HPA
                if black_sea_candidate else MIN_CYCLONE_PRESSURE_PROMINENCE_HPA
            )
            if pressure_prominence < min_pressure_prominence:
                continue

            radius_m = radius_km * 1000.0
            tangential = (v[i0:i1, j0:j1] * dx - u[i0:i1, j0:j1] * dy) / np.maximum(radius_m, 1.0)
            wind_ring = (
                (radius_km >= (75.0 if black_sea_candidate else 100.0))
                & (radius_km <= (300.0 if black_sea_candidate else 300.0))
                & np.isfinite(tangential)
            )
            if np.count_nonzero(wind_ring) < 20:
                continue
            mean_tangential = float(np.nanmean(tangential[wind_ring]))
            min_tangential = (
                BLACK_SEA_MIN_CYCLONIC_TANGENTIAL_WIND_MS
                if black_sea_candidate else MIN_CYCLONIC_TANGENTIAL_WIND_MS
            )
            if mean_tangential < min_tangential:
                continue

            clat, clon = float(la[mi]), float(lo[mj])
            distance = haversine_km(ISTANBUL_LAT, ISTANBUL_LON, clat, clon)
            if distance > RADIUS_KM:
                continue
            bearing = bearing_deg(ISTANBUL_LAT, ISTANBUL_LON, clat, clon)
            candidates.append({
                "type": "low",
                "classification": "surface_wind_confirmed_cyclonic_vortex",
                "detection_method": "10m_vorticity_ccw_wind_and_mslp_depression",
                "pressure_hpa": round(pmin, 1),
                "latitude": round(clat, 3),
                "longitude": round(clon, 3),
                "distance_km": round(distance, 1),
                "prominence_hpa": round(pressure_prominence, 2),
                "pressure_prominence_hpa": round(pressure_prominence, 2),
                "pressure_vorticity_offset_km": round(offset, 1),
                "relative_vorticity_s1": round(peak, 8),
                "vorticity_prominence_s1": round(vort_prominence, 8),
                "mean_cyclonic_wind_ms": round(mean_tangential, 1),
                "wind_height_m": 10,
                "center_within_search_radius": True,
                "intersects_search_radius": True,
                "bearing_deg": round(bearing),
                "direction": direction(bearing),
            })

    candidates.sort(key=lambda c: (c["pressure_hpa"], -c["relative_vorticity_s1"], -c["mean_cyclonic_wind_ms"]))
    return deduplicate_center_candidates(candidates)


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

    # Strongest pressure extrema first; use prominence as a tie-breaker.
    candidates.sort(
        key=lambda c: (
            c["type"],
            c["pressure_hpa"] if c["type"] == "low" else -c["pressure_hpa"],
            -c["prominence_hpa"],
        )
    )
    # Keep spatially distinct centres regardless of how many stronger systems
    # exist elsewhere in the search circle. This is the explicit replacement
    # for the old global top-six cut that could erase the Black Sea cyclone.
    kept = deduplicate_center_candidates(candidates)
    for center in kept:
        bearing = bearing_deg(
            ISTANBUL_LAT, ISTANBUL_LON,
            center["latitude"], center["longitude"]
        )
        center["bearing_deg"] = round(bearing)
        center["direction"] = direction(bearing)
    return kept
