import unittest
from datetime import datetime, timezone

import update_istanbul_sst as sst

NOW = datetime(2026, 12, 1, 6, tzinfo=timezone.utc)


def answer(value, when="2026-12-01T06:00"):
    return {"current": {"time": when, "sea_surface_temperature": value}}


class SeaTemperatureTests(unittest.TestCase):
    def test_average_of_usable_points(self):
        doc = sst.build_document([answer(14.0), answer(14.4), answer(None), answer(99.0)], NOW)
        self.assertEqual(doc["average_c"], 14.2)
        self.assertEqual(len(doc["points"]), 2)
        self.assertEqual(doc["updated_at_utc"], "2026-12-01T06:00:00Z")

    def test_too_few_points_publishes_nothing(self):
        with self.assertRaises(ValueError):
            sst.build_document([answer(14.0), answer(None), answer(None), answer(None)], NOW)

    def test_old_source_values_are_ignored(self):
        with self.assertRaises(ValueError):
            sst.build_document([answer(14.0, "2026-11-20T00:00")] * 4, NOW)

    def test_request_asks_for_every_point(self):
        url = sst.request_url()
        self.assertIn("current=sea_surface_temperature", url)
        self.assertEqual(url.split("latitude=")[1].split("&")[0].count("%2C"), len(sst.POINTS) - 1)


if __name__ == "__main__":
    unittest.main()
