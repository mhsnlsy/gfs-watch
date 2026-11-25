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

from detector import detect_centers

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
                values = (values.reshape(nj, ni) / 100.0)

                lats = latitudes[:, 0]
                lons = longitudes[0, :]

                if lats[0] > lats[-1]:
                    pass
                else:
                    values = values[::-1, :]
                    lats = lats[::-1]

                return values, lats, lons, {
                    "shortName": short_name,
                    "name": name,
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

def inspect_target_grid(values, lats, lons, target_lat=48.370, target_lon=40.125, radius=1):
    # Print the raw GFS MSLP values around the Windy comparison point.
    # This is diagnostic only and does not alter center detection.
    lat_idx = int(np.argmin(np.abs(lats - target_lat)))
    lon_idx = int(np.argmin(np.abs(((lons - target_lon + 180) % 360) - 180)))
    rows = []
    for i in range(max(0, lat_idx-radius), min(len(lats), lat_idx+radius+1)):
        for j in range(max(0, lon_idx-radius), min(len(lons), lon_idx+radius+1)):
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
        },
        "neighbors": rows,
    }

def analyze_file(path):
    values, lats, lons, grid = read_mslp(path)
    centers = detect_centers(values, lats, lons)
    diagnostic = inspect_target_grid(values, lats, lons)
    return {
        "status": "ok",
        "source": "NOAA GFS 0.25° GRIB2",
        "analysis": {
            "center_latitude": 41.014,
            "center_longitude": 28.950,
            "diameter_km": 2500,
            "radius_km": 1250,
            "thresholds": {"low_hpa": 1013, "high_hpa": 1023},
            "centers": centers,
        },
        "grid": grid,
        "diagnostic_windy_target": diagnostic,
    }

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python analyze_grib2.py FILE")
    print(json.dumps(analyze_file(Path(sys.argv[1])), ensure_ascii=False, indent=2))
