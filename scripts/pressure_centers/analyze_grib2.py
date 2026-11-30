import json
import sys
from pathlib import Path

import numpy as np
from eccodes import (
    codes_grib_new_from_file,
    codes_get,
    codes_get_array,
    codes_release,
)

from detector import (DETECTOR_VERSION, RADIUS_KM, CENTER_SCAN_RADIUS_KM, ISTANBUL_LAT, ISTANBUL_LON, MIN_CYCLONIC_VORTICITY_S1, MIN_CYCLONIC_TANGENTIAL_WIND_MS, MIN_CYCLONE_PRESSURE_PROMINENCE_HPA, BLACK_SEA_LOW_THRESHOLD_HPA, BLACK_SEA_MIN_PROMINENCE_HPA, BLACK_SEA_MIN_CYCLONIC_VORTICITY_S1, BLACK_SEA_MIN_CYCLONIC_TANGENTIAL_WIND_MS, BLACK_SEA_MIN_CYCLONE_PRESSURE_PROMINENCE_HPA, detect_centers, detect_black_sea_low_pressure_areas, detect_low_pressure_areas, detect_surface_cyclonic_vortices, relative_vorticity_10m, haversine_km)


def read_mslp(path):
    with open(path, "rb") as handle:
        while True:
            gid = codes_grib_new_from_file(handle)
            if gid is None:
                break
            try:
                short_name = str(codes_get(gid, "shortName"))
                name = str(codes_get(gid, "name"))
                if short_name not in ("prmsl", "mslet") and "mean sea level pressure" not in name.lower():
                    continue

                values = np.asarray(codes_get_array(gid, "values"), dtype=float)
                ni = int(codes_get(gid, "Ni"))
                nj = int(codes_get(gid, "Nj"))
                latitudes = np.asarray(codes_get_array(gid, "latitudes"), dtype=float).reshape(nj, ni)
                longitudes = np.asarray(codes_get_array(gid, "longitudes"), dtype=float).reshape(nj, ni)

                # Confirm this is a regular lat/lon grid before reducing the
                # 2-D coordinate arrays to their 1-D axes.
                lats = latitudes[:, 0].copy()
                lons = longitudes[0, :].copy()
                if not np.allclose(latitudes, lats[:, None], atol=1e-4):
                    raise RuntimeError("Unexpected GRIB latitude layout; refusing unsafe reshape")
                if not np.allclose(longitudes, lons[None, :], atol=1e-4):
                    raise RuntimeError("Unexpected GRIB longitude layout; refusing unsafe reshape")

                values = values.reshape(nj, ni)
                units = str(codes_get(gid, "units"))
                normalized_units = units.strip().lower()
                if normalized_units in ("pa", "pascal", "pascals"):
                    values = values / 100.0
                elif normalized_units in ("hpa", "mb", "mbar", "millibar"):
                    pass
                elif float(np.nanmedian(values)) > 2000:
                    # GFS PRMSL is normally encoded in Pa. This fallback is
                    # explicit and reported, rather than silently mis-scaling.
                    values = values / 100.0
                else:
                    raise RuntimeError(f"Unrecognized MSLP units: {units}")

                if lats[0] < lats[-1]:
                    values = values[::-1, :]
                    lats = lats[::-1]
                if lons[0] > lons[-1]:
                    values = values[:, ::-1]
                    lons = lons[::-1]

                return values, lats, lons, {
                    "shortName": short_name,
                    "name": name,
                    "units_in_grib": units,
                    "units_output": "hPa",
                    "Ni": ni,
                    "Nj": nj,
                    "lat_min": round(float(np.nanmin(lats)), 3),
                    "lat_max": round(float(np.nanmax(lats)), 3),
                    "lon_min": round(float(np.nanmin(lons)), 3),
                    "lon_max": round(float(np.nanmax(lons)), 3),
                }
            finally:
                codes_release(gid)

    raise RuntimeError("MSLP/prmsl field not found in GRIB2")



def read_10m_winds(path, reference_lats, reference_lons):
    """Read 10 m U/V components and verify they share the MSLP grid."""
    fields = {}
    with open(path, "rb") as handle:
        while True:
            gid = codes_grib_new_from_file(handle)
            if gid is None:
                break
            try:
                short_name = str(codes_get(gid, "shortName"))
                component = {"10u": "u", "u10": "u", "10v": "v", "v10": "v"}.get(short_name)
                if component is None:
                    continue
                if str(codes_get(gid, "typeOfLevel")) not in ("heightAboveGround", "heightAboveGroundLayer"):
                    continue
                if int(codes_get(gid, "level")) != 10:
                    continue
                ni, nj = int(codes_get(gid, "Ni")), int(codes_get(gid, "Nj"))
                latitudes = np.asarray(codes_get_array(gid, "latitudes"), dtype=float).reshape(nj, ni)
                longitudes = np.asarray(codes_get_array(gid, "longitudes"), dtype=float).reshape(nj, ni)
                field = np.asarray(codes_get_array(gid, "values"), dtype=float).reshape(nj, ni)
                lats, lons = latitudes[:, 0].copy(), longitudes[0, :].copy()
                if not np.allclose(latitudes, lats[:, None], atol=1e-4):
                    raise RuntimeError("Unexpected 10 m wind latitude layout")
                if not np.allclose(longitudes, lons[None, :], atol=1e-4):
                    raise RuntimeError("Unexpected 10 m wind longitude layout")
                if lats[0] < lats[-1]:
                    field, lats = field[::-1, :], lats[::-1]
                if lons[0] > lons[-1]:
                    field, lons = field[:, ::-1], lons[::-1]
                if not np.allclose(lats, reference_lats, atol=1e-4):
                    raise RuntimeError("10 m wind latitude grid differs from MSLP")
                if not np.allclose(lons, reference_lons, atol=1e-4):
                    raise RuntimeError("10 m wind longitude grid differs from MSLP")
                fields[component] = field
            finally:
                codes_release(gid)
    missing = {"u", "v"} - set(fields)
    if missing:
        raise RuntimeError("GFS GRIB2 is missing 10 m wind components: " + ", ".join(sorted(missing)))
    return fields["u"], fields["v"]


def inspect_target_grid(values, lats, lons, target_lat=48.370, target_lon=40.125, radius=2):
    # Exact nearest model grid point and surrounding raw values used for the
    # Windy/GFS comparison. This diagnostic is carried through to the website.
    lat_idx = int(np.argmin(np.abs(lats - target_lat)))
    lon_idx = int(np.argmin(np.abs(((lons - target_lon + 180) % 360) - 180)))
    rows = []
    for i in range(max(0, lat_idx - radius), min(len(lats), lat_idx + radius + 1)):
        for j in range(max(0, lon_idx - radius), min(len(lons), lon_idx + radius + 1)):
            rows.append({
                "lat": round(float(lats[i]), 3),
                "lon": round(float(lons[j]), 3),
                "mslp_hpa": round(float(values[i, j]), 2),
            })
    return {
        "target": {"lat": target_lat, "lon": target_lon},
        "nearest_grid": {
            "lat": round(float(lats[lat_idx]), 3),
            "lon": round(float(lons[lon_idx]), 3),
            "mslp_hpa": round(float(values[lat_idx, lon_idx]), 2),
            "distance_to_target_km": round(haversine_km(
                target_lat, target_lon, float(lats[lat_idx]), float(lons[lon_idx])
            ), 2),
        },
        "neighbors": rows,
    }


def regional_audit(values, lats, lons):
    lat_grid = np.broadcast_to(lats[:, None], values.shape)
    lon_grid = np.broadcast_to(lons[None, :], values.shape)
    lat1 = np.radians(ISTANBUL_LAT)
    lat2 = np.radians(lat_grid)
    dlat = lat2 - lat1
    dlon = np.radians(lon_grid - ISTANBUL_LON)
    a = np.sin(dlat / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin(dlon / 2) ** 2
    distances = 2 * 6371.0088 * np.arcsin(np.sqrt(np.clip(a, 0, 1)))
    inside = (distances <= RADIUS_KM) & np.isfinite(values)
    regional = np.where(inside, values, np.nan)
    if not np.isfinite(regional).any():
        raise RuntimeError(f"No valid MSLP grid points inside the {RADIUS_KM:.0f} km search radius")

    scan_inside = (distances <= CENTER_SCAN_RADIUS_KM) & np.isfinite(values)
    scan_values = np.where(scan_inside, values, np.nan)
    if not np.isfinite(scan_values).any():
        raise RuntimeError(f"No valid MSLP grid points inside the {CENTER_SCAN_RADIUS_KM:.0f} km buffered scan")
    scan_min_flat = int(np.nanargmin(scan_values))
    scan_min_i, scan_min_j = np.unravel_index(scan_min_flat, scan_values.shape)

    min_flat = int(np.nanargmin(regional))
    min_i, min_j = np.unravel_index(min_flat, regional.shape)
    # Audit all genuinely deep lows, not just the arbitrary 995 hPa cutoff.
    # This makes a 993 hPa cyclone visible even if it is not the regional
    # minimum, while also exposing whether the detector is receiving the
    # pressure field we expect.
    strong = np.argwhere(inside & (values <= 1010.0))
    strong_points = []
    if strong.size:
        strong = sorted(strong.tolist(), key=lambda ij: float(values[ij[0], ij[1]]))[:50]
        for i, j in strong:
            strong_points.append({
                "pressure_hpa": round(float(values[i, j]), 2),
                "latitude": round(float(lats[i]), 3),
                "longitude": round(float(lons[j]), 3),
                "distance_km": round(float(distances[i, j]), 1),
            })
    return {
        "search_radius_km": RADIUS_KM,
        "scan_radius_km": CENTER_SCAN_RADIUS_KM,
        "extended_scan_minimum": {
            "pressure_hpa": round(float(values[scan_min_i, scan_min_j]), 2),
            "latitude": round(float(lats[scan_min_i]), 3),
            "longitude": round(float(lons[scan_min_j]), 3),
            "distance_km": round(float(distances[scan_min_i, scan_min_j]), 1),
        },
        "regional_minimum": {
            "pressure_hpa": round(float(values[min_i, min_j]), 2),
            "latitude": round(float(lats[min_i]), 3),
            "longitude": round(float(lons[min_j]), 3),
            "distance_km": round(float(distances[min_i, min_j]), 1),
        },
        "gridpoint_counts": {
            "at_or_below_995_hpa": int(np.count_nonzero(inside & (values <= 995.0))),
            "at_or_below_1010_hpa": int(np.count_nonzero(inside & (values <= 1010.0))),
            "at_or_below_1000_hpa": int(np.count_nonzero(inside & (values <= 1000.0))),
            "at_or_below_1013_hpa": int(np.count_nonzero(inside & (values <= 1013.0))),
        },
        "strong_low_gridpoints": strong_points,
    }


def analyze_file(path):
    values, lats, lons, grid = read_mslp(path)
    centers = detect_centers(values, lats, lons)
    low_areas = detect_low_pressure_areas(values, lats, lons)
    black_sea_low_areas = detect_black_sea_low_pressure_areas(values, lats, lons)
    u10m, v10m = read_10m_winds(path, lats, lons)
    vorticity10m = relative_vorticity_10m(u10m, v10m, lats, lons)
    wind_confirmed_lows = detect_surface_cyclonic_vortices(values, vorticity10m, u10m, v10m, lats, lons)

    # Merge independent 10 m confirmation into an existing low, or add a
    # new shallow cyclone that the absolute MSLP threshold would otherwise miss.
    for vortex in wind_confirmed_lows:
        duplicate_index = next((
            index for index, center in enumerate(centers)
            if center.get("type") == "low"
            and haversine_km(float(center["latitude"]), float(center["longitude"]),
                             float(vortex["latitude"]), float(vortex["longitude"])) < 350.0
        ), None)
        if duplicate_index is None:
            centers.append(vortex)
        else:
            centers[duplicate_index].update({
                key: value for key, value in vortex.items()
                if key not in ("type", "pressure_hpa", "latitude", "longitude", "distance_km",
                               "prominence_hpa", "bearing_deg", "direction")
            })
            if not centers[duplicate_index].get("classification"):
                centers[duplicate_index]["classification"] = "surface_wind_confirmed_cyclonic_vortex"

    # A connected low-pressure basin may not contain a closed local minimum
    # inside the 1500 km circle. Add it only when it is not already represented
    # by a conventional low centre.
    for area in low_areas + black_sea_low_areas:
        duplicate_index = next((
            index for index, center in enumerate(centers)
            if center.get("type") == "low"
            and haversine_km(
                float(center["latitude"]), float(center["longitude"]),
                float(area["latitude"]), float(area["longitude"])
            ) < 350.0
        ), None)
        if duplicate_index is None:
            centers.append(area)
            continue

        # The circle-edge candidate may be only the clipped edge of a deeper
        # cyclone. Prefer the full-basin centre found in the outer buffer.
        previous = centers[duplicate_index]
        if (
            area.get("center_within_search_radius") is False
            and float(area["pressure_hpa"]) <= float(previous["pressure_hpa"]) - 0.5
        ):
            centers[duplicate_index] = area

    audit = regional_audit(values, lats, lons)
    audit["synoptic_low_areas"] = low_areas
    audit["black_sea_low_areas"] = black_sea_low_areas
    audit["wind_detection_10m"] = {
        "method": "relative_vorticity_plus_counter_clockwise_flow_and_mslp_depression",
        "minimum_relative_vorticity_s1": MIN_CYCLONIC_VORTICITY_S1,
        "minimum_mean_cyclonic_wind_ms": MIN_CYCLONIC_TANGENTIAL_WIND_MS,
        "minimum_pressure_prominence_hpa": MIN_CYCLONE_PRESSURE_PROMINENCE_HPA,
        "detected_centres": len(wind_confirmed_lows),
    }
    grid["wind_components"] = "UGRD/VGRD at 10 m above ground"
    return {
        "status": "ok",
        "detector_version": DETECTOR_VERSION,
        "source": "NOAA GFS 0.25° GRIB2 · MSLP + 10 m surface wind",
        "analysis": {
            "center_latitude": ISTANBUL_LAT,
            "center_longitude": ISTANBUL_LON,
            "diameter_km": int(RADIUS_KM * 2),
            "radius_km": RADIUS_KM,
            "thresholds": {
                "low_hpa": 1013,
                "high_hpa": 1023,
                "black_sea_low_hpa": BLACK_SEA_LOW_THRESHOLD_HPA,
                "black_sea_prominence_hpa": BLACK_SEA_MIN_PROMINENCE_HPA,
                "black_sea_vorticity_s1": BLACK_SEA_MIN_CYCLONIC_VORTICITY_S1,
                "black_sea_tangential_wind_ms": BLACK_SEA_MIN_CYCLONIC_TANGENTIAL_WIND_MS,
                "black_sea_pressure_prominence_hpa": BLACK_SEA_MIN_CYCLONE_PRESSURE_PROMINENCE_HPA,
            },
            "centers": centers,
        },
        "grid": grid,
        "diagnostic_windy_target": inspect_target_grid(values, lats, lons),
        "regional_audit": audit,
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python analyze_grib2.py FILE")
    print(json.dumps(analyze_file(Path(sys.argv[1])), ensure_ascii=False, indent=2))
