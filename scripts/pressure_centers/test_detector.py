import unittest

import numpy as np

from detector import (
    CENTER_SCAN_RADIUS_KM,
    RADIUS_KM,
    detect_low_pressure_areas,
    haversine_km,
)


class BufferedCycloneDetectionTests(unittest.TestCase):
    def test_cyclone_outside_core_is_detected_when_pressure_area_reaches_core(self):
        lats = np.arange(35.0, 62.01, 0.25)
        lons = np.arange(10.0, 56.01, 0.25)
        lat_grid = lats[:, None]
        lon_grid = lons[None, :]

        # Synthetic deep low over western Russia. Its centre is outside the
        # 1500 km reporting circle, while its closed pressure field crosses it.
        center_lat, center_lon = 54.0, 38.0
        distance = haversine_km(41.014, 28.950, center_lat, center_lon)
        self.assertGreater(distance, RADIUS_KM)
        self.assertLessEqual(distance, CENTER_SCAN_RADIUS_KM)

        normalized = ((lat_grid - center_lat) / 1.5) ** 2 + ((lon_grid - center_lon) / 2.0) ** 2
        values = 1018.0 - 28.0 * np.exp(-0.5 * normalized)

        basins = detect_low_pressure_areas(values, lats, lons)
        self.assertTrue(basins, "A basin crossing the main radius must be detected")
        cyclone = min(basins, key=lambda item: item["pressure_hpa"])
        self.assertFalse(cyclone["center_within_search_radius"])
        self.assertTrue(cyclone["intersects_search_radius"])
        self.assertAlmostEqual(cyclone["latitude"], center_lat, delta=0.25)
        self.assertAlmostEqual(cyclone["longitude"], center_lon, delta=0.25)
        self.assertLess(cyclone["pressure_hpa"], 995.0)

    def test_isolated_low_beyond_outer_buffer_is_not_reported(self):
        lats = np.arange(35.0, 66.01, 0.25)
        lons = np.arange(10.0, 60.01, 0.25)
        lat_grid = lats[:, None]
        lon_grid = lons[None, :]

        center_lat, center_lon = 60.0, 45.0
        self.assertGreater(haversine_km(41.014, 28.950, center_lat, center_lon), CENTER_SCAN_RADIUS_KM)
        normalized = ((lat_grid - center_lat) / 0.8) ** 2 + ((lon_grid - center_lon) / 1.0) ** 2
        values = 1018.0 - 28.0 * np.exp(-0.5 * normalized)

        self.assertFalse(detect_low_pressure_areas(values, lats, lons))


if __name__ == "__main__":
    unittest.main()
