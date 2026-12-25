import unittest
import urllib.error
from datetime import datetime, timedelta, timezone

import backfill_model_score_history as history
import update_ai_models as ai

RUN = datetime(2026, 11, 1, 0, tzinfo=timezone.utc)


def doc(first_missing=6, hours=384, rain=0.5):
    times = [(RUN + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours + 1)]

    def series(value):
        return [None if h < first_missing else value for h in range(hours + 1)]

    precipitation = series(rain)
    precipitation[first_missing] = None
    return {"hourly": {
        "time": times,
        "temperature_2m": series(10.0),
        "wind_speed_10m": series(12.0),
        "precipitation": precipitation,
        "geopotential_height_500hPa": series(5600.0),
        "temperature_500hPa": series(-22.0),
        "temperature_850hPa": series(3.0),
    }}


class AiModelTests(unittest.TestCase):
    def test_only_native_six_hour_steps_are_kept(self):
        points = ai.upper_points(doc(), RUN)
        self.assertEqual([p["forecast_hour"] for p in points], list(range(6, 385, 6)))

    def test_rain_is_a_full_six_hour_sum(self):
        points = {p["forecast_hour"]: p for p in ai.surface_points(doc(), RUN)}
        self.assertEqual(points[24]["precipitation_6h_mm"], 3.0)
        # AIGFS-like gap in the first hours: no partial total is invented.
        self.assertIsNone(points[6]["precipitation_6h_mm"])

    def test_wrong_cycle_is_rejected(self):
        with self.assertRaises(history.RunUnavailable):
            ai.upper_points(doc(), RUN + timedelta(hours=12))

    def test_short_series_is_incomplete(self):
        points = ai.upper_points(doc(hours=120), RUN)
        self.assertFalse(ai.complete_series(points, ("temperature_850hpa_c",)))
        self.assertTrue(ai.complete_series(ai.upper_points(doc(), RUN), ("temperature_850hpa_c",)))

    def test_model_ends_at_its_own_last_hour(self):
        # AIFS publishes 360 h: complete for AIFS, and nothing is invented after F+360.
        points = ai.upper_points(doc(hours=360), RUN)
        self.assertEqual(points[-1]["forecast_hour"], 360)
        fresh = RUN + timedelta(hours=8)
        fields = ("temperature_850hpa_c",)
        self.assertTrue(ai.complete_series(points, fields, ai.required_reach("aifs", RUN, fresh)))
        self.assertFalse(ai.complete_series(points, fields, ai.required_reach("aigfs", RUN, fresh)))

    def test_every_required_upper_field_is_requested(self):
        # The provider only returns what is asked for; a field that is checked
        # but not requested rejects every cycle as incomplete.
        requested = ai.UPPER_HOURLY.split(",")
        full = doc()["hourly"]
        answer = {"hourly": {key: full[key] for key in ["time", *requested]}}
        self.assertTrue(ai.complete_series(
            ai.upper_points(answer, RUN),
            ("geopotential_height_500hpa_m", "temperature_500hpa_c", "temperature_850hpa_c")))

    def test_cycles_cover_four_daily_runs(self):
        found = ai.cycles(RUN + timedelta(hours=1), RUN + timedelta(hours=24))
        self.assertEqual([(r.day, r.hour) for r in found], [(1, 6), (1, 12), (1, 18), (2, 0)])

    def test_files_overlap_without_gaps(self):
        self.assertGreater(ai.RECENT_DAYS, ai.MATURITY_DAYS)
        self.assertGreater(ai.MATURITY_DAYS * 24, ai.MAX_FORECAST_HOUR + 48)

    def test_igra_outage_keeps_the_published_archive(self):
        calls = []

        def down():
            calls.append(1)
            raise urllib.error.HTTPError("https://example.test/igra.zip", 503, "Service Unavailable", {}, None)

        errors = []
        kept = ai.refresh_backfill(RUN, 1, errors, {}, download=down, pause=0)
        self.assertEqual(len(calls), 3, "retries before giving up")
        self.assertTrue(kept.get("pair_counts"), "the existing archive is returned untouched")
        self.assertEqual(len(errors), 4)
        self.assertIn("kept the previously published score archive", errors[-1])


if __name__ == "__main__":
    unittest.main()
