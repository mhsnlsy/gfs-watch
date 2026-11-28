import sys
import unittest
import urllib.parse
from datetime import datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backfill_model_score_history import (
    extract_upper_air_points,
    single_runs_url,
    merge_pair_buckets,
    nearest_point,
    pairs_for_run,
    parse_utc,
    sounding_requirements,
)


class HistoricalBackfillTests(unittest.TestCase):
    def setUp(self):
        self.run = datetime(2026, 11, 24, 0, tzinfo=timezone.utc)

    def test_extracts_open_meteo_single_run_pressure_level_fields(self):
        doc = {
            "hourly": {
                "time": [
                    "2026-11-24T00:00",
                    "2026-11-24T03:00",
                    "2026-11-24T06:00",
                ],
                "geopotential_height_500hPa": [5700, 5710, None],
                "temperature_850hPa": [5.5, 5.2, 4.8],
            }
        }
        points = extract_upper_air_points(doc, self.run)
        self.assertEqual(len(points), 3)
        self.assertEqual(points[1]["forecast_hour"], 3)
        self.assertEqual(points[1]["geopotential_height_500hpa_m"], 5710)
        self.assertIsNone(points[2]["geopotential_height_500hpa_m"])
        self.assertEqual(points[2]["temperature_850hpa_c"], 4.8)

    def test_rejects_a_different_returned_model_run(self):
        doc = {
            "hourly": {
                "time": ["2026-11-24T12:00"],
                "geopotential_height_500hPa": [5700],
                "temperature_850hPa": [5.5],
            }
        }
        with self.assertRaises(Exception):
            extract_upper_air_points(doc, self.run)

    def test_single_runs_url_uses_exact_model_cycle_and_pressure_levels(self):
        gfs_url = single_runs_url("gfs", self.run)
        gfs = urllib.parse.urlparse(gfs_url)
        gfs_query = urllib.parse.parse_qs(gfs.query)
        self.assertEqual(gfs.netloc, "single-runs-api.open-meteo.com")
        self.assertEqual(gfs_query["run"], ["2026-11-24T00:00"])
        self.assertEqual(gfs_query["models"], ["ncep_gfs_global"])
        self.assertEqual(gfs_query["forecast_hours"], ["241"])
        self.assertIn("geopotential_height_500hPa", gfs_query["hourly"][0])
        ecmwf_query = urllib.parse.parse_qs(
            urllib.parse.urlparse(single_runs_url("ecmwf", self.run)).query
        )
        self.assertEqual(ecmwf_query["models"], ["ecmwf_ifs025"])

    def test_matches_actual_level_time_within_90_minutes(self):
        points = [{
            "forecast_hour": 24,
            "valid_time_utc": "2026-11-25T00:00:00Z",
            "geopotential_height_500hpa_m": 5700,
            "temperature_850hpa_c": 5.5,
        }]
        self.assertIsNotNone(nearest_point(points, datetime(2026, 11, 25, 1, 30, tzinfo=timezone.utc)))
        self.assertIsNone(nearest_point(points, datetime(2026, 11, 25, 1, 31, tzinfo=timezone.utc)))

    def test_builds_forecast_observation_pairs_and_climatology_anomalies(self):
        sounding = {
            "sounding_id": "TUM00017064-2026112500",
            "nominal_time_utc": "2026-11-25T00:00:00Z",
            "nominal_hour_utc": 0,
            "month_utc": 11,
            "levels": {
                "hgt500mb": {"value": 5680, "valid_time_utc": "2026-11-25T00:30:00Z", "quality_flag": "A"},
                "tmp850mb": {"value": 6.2, "valid_time_utc": "2026-11-25T00:30:00Z", "quality_flag": "A"},
            },
        }
        points = [{
            "forecast_hour": 24,
            "valid_time_utc": "2026-11-25T00:00:00Z",
            "geopotential_height_500hpa_m": 5690,
            "temperature_850hpa_c": 5.8,
        }]
        climate = {"groups": {"11": {"0": {
            "hgt500mb": {"mean": 5650},
            "tmp850mb": {"mean": 4.9},
        }}}}
        pairs = pairs_for_run(points, [(sounding, 24)], climate)
        hgt = pairs["hgt500mb"]["24"][0]
        tmp = pairs["tmp850mb"]["24"][0]
        self.assertEqual(hgt["forecast"], 5690)
        self.assertEqual(hgt["reference"], 5680)
        self.assertEqual(hgt["forecastAnomaly"], 40)
        self.assertAlmostEqual(tmp["referenceAnomaly"], 1.3)
        self.assertEqual(tmp["referenceRun"], sounding["sounding_id"])

    def test_requirement_map_uses_previous_synoptic_run_for_each_daily_lead(self):
        sounding = {
            "sounding_id": "TUM00017064-2026112500",
            "nominal_time_utc": "2026-11-25T00:00:00Z",
            "nominal_hour_utc": 0,
            "levels": {"tmp850mb": {"value": 6.2}},
        }
        requirements, _ = sounding_requirements(
            [sounding], datetime(2026, 11, 15, 0, tzinfo=timezone.utc),
            datetime(2026, 11, 25, 0, tzinfo=timezone.utc),
            datetime(2026, 11, 28, 0, tzinfo=timezone.utc),
        )
        self.assertIn("2026-11-24T00:00:00Z", requirements)
        self.assertIn("2026-11-15T00:00:00Z", requirements)
        self.assertEqual(len(requirements), 10)

    def test_merge_deduplicates_same_sounding_at_same_lead(self):
        target = {"hgt500mb": {"24": []}}
        pair = {"referenceRun": "s1", "validTime": "2026-11-25T00:30:00Z", "forecast": 1}
        merge_pair_buckets(target, {"hgt500mb": {"24": [pair, pair]}})
        self.assertEqual(len(target["hgt500mb"]["24"]), 1)


if __name__ == "__main__":
    unittest.main()
