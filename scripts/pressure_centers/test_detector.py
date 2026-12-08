import unittest

import numpy as np

from fetch_pressure_centers import build_tracks

from detector import (
    CENTER_SCAN_RADIUS_KM,
    RADIUS_KM,
    detect_low_pressure_areas,
    detect_black_sea_low_pressure_areas,
    relative_vorticity_10m,
    detect_surface_cyclonic_vortices,
    deduplicate_center_candidates,
    haversine_km,
)


class SingleCentrePerCycloneTests(unittest.TestCase):
    def test_seven_distinct_basins_are_not_cut_to_a_global_top_six(self):
        centres = [
            {
                "type": "low",
                "pressure_hpa": 1000.0 + index,
                "latitude": 43.0,
                "longitude": 8.0 + index * 5.0,
            }
            for index in range(7)
        ]
        # A nearby duplicate of the first low is the same physical centre.
        centres.append({
            "type": "low",
            "pressure_hpa": 999.5,
            "latitude": 43.05,
            "longitude": 8.05,
        })

        kept = deduplicate_center_candidates(centres)
        self.assertEqual(
            len(kept), 7,
            "All spatially distinct cyclones must survive; nearby duplicates collapse",
        )
        self.assertEqual(kept[0]["pressure_hpa"], 1000.0)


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




class BlackSeaSensitivityTests(unittest.TestCase):
    def test_shallow_black_sea_low_is_detected_below_1015_hpa(self):
        lats = np.arange(38.0, 51.01, 0.25)
        lons = np.arange(24.0, 47.01, 0.25)
        lat_grid = lats[:, None]
        lon_grid = lons[None, :]
        center_lat, center_lon = 43.5, 39.0

        normalized = ((lat_grid - center_lat) / 1.0) ** 2 + ((lon_grid - center_lon) / 1.2) ** 2
        values = 1016.2 - 1.8 * np.exp(-0.5 * normalized)

        basins = detect_black_sea_low_pressure_areas(values, lats, lons)
        self.assertTrue(basins, "The Black Sea regional filter must retain a shallow low")
        cyclone = basins[0]
        self.assertLessEqual(cyclone["pressure_hpa"], 1015.0)
        self.assertAlmostEqual(cyclone["latitude"], center_lat, delta=0.25)
        self.assertAlmostEqual(cyclone["longitude"], center_lon, delta=0.25)
        self.assertEqual(cyclone["classification"], "black_sea_shallow_low")


class CyclonicWindVorticityTests(unittest.TestCase):
    @staticmethod
    def synthetic_fields(rotation_sign=1.0, pressure_depth=3.0, base_pressure=1022.0):
        lats = np.arange(49.0, 36.99, -0.25)
        lons = np.arange(32.0, 46.01, 0.25)
        center_lat, center_lon = 43.5, 39.0
        lat_grid, lon_grid = lats[:, None], lons[None, :]
        earth = 6371008.8
        dx = earth * np.cos(np.radians(center_lat)) * np.radians(lon_grid - center_lon)
        dy = earth * np.radians(lat_grid - center_lat)
        radius = np.hypot(dx, dy)
        envelope = np.exp(-0.5 * (radius / 300000.0) ** 2)
        omega = 4.5e-5 * rotation_sign
        u10m, v10m = -omega * dy * envelope, omega * dx * envelope
        pressure = base_pressure - pressure_depth * np.exp(
            -0.5 * ((lat_grid - center_lat) / 1.2) ** 2
            -0.5 * ((lon_grid - center_lon) / 1.5) ** 2
        )
        zeta = relative_vorticity_10m(u10m, v10m, lats, lons)
        return pressure, zeta, u10m, v10m, lats, lons

    def test_counter_clockwise_vortex_with_shallow_pressure_dip_is_detected(self):
        fields = self.synthetic_fields(rotation_sign=1.0, pressure_depth=3.0)
        centres = detect_surface_cyclonic_vortices(*fields)
        self.assertTrue(centres, "A closed cyclonic wind circulation must be detected")
        centre = centres[0]
        self.assertEqual(centre["classification"], "surface_wind_confirmed_cyclonic_vortex")
        self.assertAlmostEqual(centre["latitude"], 43.5, delta=0.25)
        self.assertAlmostEqual(centre["longitude"], 39.0, delta=0.25)
        self.assertGreaterEqual(centre["relative_vorticity_s1"], 3.5e-5)
        self.assertGreaterEqual(centre["mean_cyclonic_wind_ms"], 3.0)
        self.assertGreaterEqual(centre["pressure_prominence_hpa"], 0.5)

    def test_vortex_embedded_in_a_ridge_above_1020_hpa_is_not_a_cyclone(self):
        fields = self.synthetic_fields(rotation_sign=1.0, pressure_depth=3.0, base_pressure=1030.0)
        self.assertFalse(detect_surface_cyclonic_vortices(*fields))

    def test_clockwise_anticyclonic_flow_is_not_reported_as_cyclone(self):
        fields = self.synthetic_fields(rotation_sign=-1.0, pressure_depth=1.5)
        self.assertFalse(detect_surface_cyclonic_vortices(*fields))

    def test_cyclonic_shear_without_pressure_depression_is_not_reported(self):
        fields = self.synthetic_fields(rotation_sign=1.0, pressure_depth=0.2)
        self.assertFalse(detect_surface_cyclonic_vortices(*fields))


class PressureCenterTrackTests(unittest.TestCase):
    @staticmethod
    def low(pressure, latitude, longitude):
        return {
            "type": "low",
            "pressure_hpa": pressure,
            "latitude": latitude,
            "longitude": longitude,
        }

    @staticmethod
    def step(hour, centers):
        return {
            "forecast_hour": hour,
            "valid_time_utc": f"2026-11-25T{hour:02d}:00:00Z",
            "centers": centers,
        }

    def test_two_cyclones_keep_separate_one_to_one_identities(self):
        steps = [
            self.step(0, [
                self.low(990.0, 54.0, 40.0),
                self.low(1004.0, 43.0, 10.0),
            ]),
            # Reverse candidate order: assignment must follow systems, not
            # the order in which the detector happened to return centres.
            self.step(6, [
                self.low(1003.0, 43.2, 10.1),
                self.low(991.0, 54.2, 40.2),
            ]),
            self.step(12, [
                self.low(992.0, 54.4, 40.4),
                self.low(1002.0, 43.4, 10.2),
            ]),
        ]

        tracks = build_tracks(steps)
        self.assertEqual(len(tracks), 2)
        self.assertEqual(len({track["id"] for track in tracks}), 2)
        self.assertTrue(all(len(track["points"]) == 3 for track in tracks))

        northern_track = next(
            track for track in tracks if track["points"][0]["longitude"] > 30
        )
        western_track = next(
            track for track in tracks if track["points"][0]["longitude"] < 20
        )
        self.assertTrue(all(point["longitude"] > 30 for point in northern_track["points"]))
        self.assertTrue(all(point["longitude"] < 20 for point in western_track["points"]))

    def test_missing_forecast_step_ends_track_and_prevents_later_reconnection(self):
        steps = [
            self.step(0, [self.low(990.0, 54.0, 40.0)]),
            self.step(6, []),
            self.step(12, [self.low(995.0, 53.5, 40.5)]),
        ]

        tracks = build_tracks(steps)
        self.assertEqual(len(tracks), 2)
        self.assertNotEqual(tracks[0]["id"], tracks[1]["id"])
        self.assertEqual([len(track["points"]) for track in tracks], [1, 1])
        self.assertTrue(all(track["lifecycle"] == "veri yetersiz" for track in tracks))

    def test_unphysical_six_hour_jump_starts_a_new_track(self):
        steps = [
            self.step(0, [self.low(990.0, 54.0, 40.0)]),
            self.step(6, [self.low(995.0, 42.0, 10.0)]),
        ]

        tracks = build_tracks(steps)
        self.assertEqual(len(tracks), 2)
        self.assertTrue(all(len(track["points"]) == 1 for track in tracks))

    def test_subthreshold_pressure_wobble_preserves_weakening_label(self):
        steps = [
            self.step(0, [self.low(997.6, 54.0, 40.0)]),
            self.step(6, [self.low(999.4, 54.1, 40.1)]),
            self.step(12, [self.low(999.2, 54.2, 40.2)]),
        ]

        tracks = build_tracks(steps)
        middle = tracks[0]["points"][1]
        self.assertEqual(middle["lifecycle"], "zayıflıyor")


if __name__ == "__main__":
    unittest.main()
