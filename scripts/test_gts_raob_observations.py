import sys
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
from update_gts_raob_observations import (
    FULL_SCAN_MAX_AGE_HOURS,
    INCREMENTAL_MAX_AGE_HOURS,
    combine_soundings,
    gts_feed_status,
    latest_gts_observation_time,
    is_feed_filename,
    list_feed_files,
    normalize_decoded_soundings,
)



class FakeFTP:
    def __init__(self, entries):
        self.entries = entries

    def mlsd(self):
        return iter(self.entries)


class GtsRadiosondeTests(unittest.TestCase):
    def test_feed_filename_accepts_noaa_txt_suffix(self):
        self.assertTrue(is_feed_filename("sn.0000.txt"))
        self.assertTrue(is_feed_filename("sn.0300.txt"))
        self.assertTrue(is_feed_filename("sn.0000"))
        self.assertFalse(is_feed_filename("ls-l"))
        self.assertFalse(is_feed_filename("sn.0000.bin"))



    def test_prior_gts_report_is_retained_across_incremental_polls(self):
        now = datetime(2026, 11, 28, 1, 0, tzinfo=timezone.utc)
        previous = [{
            "sounding_id": "TUM00017064-2026112712",
            "nominal_time_utc": "2026-11-27T12:00:00Z",
            "levels": {
                "tmp850mb": {
                    "value": 5.8,
                    "valid_time_utc": "2026-11-27T11:33:00Z",
                    "source": "NWSTG GTS TEMP",
                },
                "hgt500mb": {
                    "value": 5700,
                    "valid_time_utc": "2026-11-27T11:33:00Z",
                    "source": "NWSTG GTS TEMP",
                },
            },
        }]
        latest = latest_gts_observation_time(previous)
        self.assertEqual(latest, "2026-11-27T11:33:00Z")
        self.assertEqual(gts_feed_status(latest, now, None), "station_report_found")

    def test_gts_status_turns_stale_only_after_twenty_six_hours(self):
        now = datetime(2026, 11, 28, 14, 0, tzinfo=timezone.utc)
        latest = "2026-11-27T11:33:00Z"
        self.assertEqual(
            gts_feed_status(latest, now, None),
            "feed_available_no_station_report",
        )

    def test_incremental_scan_reads_only_last_sixteen_fresh_files(self):
        now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
        entries = []
        for index in range(24):
            modified = now - timedelta(minutes=5 * (23 - index))
            entries.append((
                f"sn.{index:04d}.txt",
                {"modify": modified.strftime("%Y%m%d%H%M%S"), "size": "1000"},
            ))
        selected = list_feed_files(FakeFTP(entries), now, full_scan=False)
        self.assertEqual(len(selected), 16)
        self.assertEqual(selected[0][0], "sn.0008.txt")
        self.assertEqual(selected[-1][0], "sn.0023.txt")
        self.assertEqual(INCREMENTAL_MAX_AGE_HOURS, 2)

    def test_daily_full_scan_reads_entire_available_ring(self):
        now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
        entries = []
        for index in range(24):
            modified = now - timedelta(minutes=5 * (23 - index))
            entries.append((
                f"sn.{index:04d}.txt",
                {"modify": modified.strftime("%Y%m%d%H%M%S"), "size": "1000"},
            ))
        selected = list_feed_files(FakeFTP(entries), now, full_scan=True)
        self.assertEqual(len(selected), 24)
        self.assertEqual(FULL_SCAN_MAX_AGE_HOURS, 26)

    def test_only_direct_reported_standard_levels_are_used(self):
        now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
        profile = [
            SimpleNamespace(pressure_hpa=850.0, temp_c=7.4, height_m=1450.0, derived=[]),
            SimpleNamespace(pressure_hpa=500.0, temp_c=-18.0, height_m=5650.0, derived=[]),
            SimpleNamespace(pressure_hpa=700.0, temp_c=2.0, height_m=3000.0, derived=[]),
        ]
        sounding = SimpleNamespace(station_id="17064", timestamp_utc=now, profile=profile, parts=[])
        rows = normalize_decoded_soundings([sounding], now)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["levels"]["tmp850mb"]["value"], 7.4)
        self.assertEqual(rows[0]["levels"]["hgt500mb"]["value"], 5650.0)
        self.assertEqual(rows[0]["levels"]["tmp850mb"]["source"], "NWSTG GTS TEMP")

    def test_uses_31313_launch_time_when_reported(self):
        now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
        profile = [
            SimpleNamespace(pressure_hpa=850.0, temp_c=7.4, height_m=1450.0, derived=[]),
            SimpleNamespace(pressure_hpa=500.0, temp_c=-18.0, height_m=5650.0, derived=[]),
        ]
        report = SimpleNamespace(sounding_system=SimpleNamespace(launch_time="11:34"))
        sounding = SimpleNamespace(
            station_id="17064", timestamp_utc=now, profile=profile, parts=[], reports=[report]
        )
        row = normalize_decoded_soundings([sounding], now)[0]
        self.assertEqual(row["levels"]["tmp850mb"]["valid_time_utc"], "2026-11-28T11:34:00Z")
        self.assertIn("31313 reported launch time", row["levels"]["hgt500mb"]["time_basis"])

    def test_launch_clock_crossing_midnight_uses_nearest_utc_date(self):
        now = datetime(2026, 11, 28, 0, 0, tzinfo=timezone.utc)
        profile = [SimpleNamespace(pressure_hpa=850.0, temp_c=7.4, height_m=1450.0, derived=[])]
        report = SimpleNamespace(sounding_system=SimpleNamespace(launch_time="23:36"))
        sounding = SimpleNamespace(
            station_id="17064", timestamp_utc=now, profile=profile, parts=[], reports=[report]
        )
        row = normalize_decoded_soundings([sounding], now)[0]
        self.assertEqual(row["levels"]["tmp850mb"]["valid_time_utc"], "2026-11-27T23:36:00Z")

    def test_derived_values_and_wrong_station_are_rejected(self):
        now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
        profile = [
            SimpleNamespace(pressure_hpa=850.0, temp_c=8.0, height_m=1450.0, derived=["Temp"]),
            SimpleNamespace(pressure_hpa=500.0, temp_c=-20.0, height_m=5600.0, derived=["Height", "Temp"]),
        ]
        wrong = SimpleNamespace(station_id="17062", timestamp_utc=now, profile=profile, parts=[])
        target = SimpleNamespace(station_id="17064", timestamp_utc=now, profile=profile, parts=[])
        self.assertEqual(normalize_decoded_soundings([wrong, target], now), [])

    def test_gts_has_priority_and_igra_fills_missing_level(self):
        now = datetime(2026, 11, 28, 13, 0, tzinfo=timezone.utc)
        key, stamp = "TUM00017064-2026112812", "2026-11-28T12:00:00Z"
        gts = [{"sounding_id": key, "nominal_time_utc": stamp, "levels": {
            "tmp850mb": {"value": 7.4, "valid_time_utc": stamp, "source": "NWSTG GTS TEMP"}
        }}]
        igra = [{"sounding_id": key, "nominal_time_utc": stamp, "nominal_hour_utc": 12, "month_utc": 11,
                 "levels": {
                     "tmp850mb": {"value": 7.1, "valid_time_utc": stamp, "source": "NOAA IGRA 2.2"},
                     "hgt500mb": {"value": 5650, "valid_time_utc": stamp, "source": "NOAA IGRA 2.2"}
                 }}]
        merged = combine_soundings(gts, igra, [], now)
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["levels"]["tmp850mb"]["value"], 7.4)
        self.assertEqual(merged[0]["levels"]["tmp850mb"]["source"], "NWSTG GTS TEMP")
        self.assertEqual(merged[0]["levels"]["hgt500mb"]["source"], "NOAA IGRA 2.2")

    def test_previous_live_soundings_are_retained(self):
        now = datetime(2026, 11, 28, 13, 0, tzinfo=timezone.utc)
        stamp = "2026-11-27T00:00:00Z"
        previous = [{"sounding_id": "TUM00017064-2026112700", "nominal_time_utc": stamp,
                     "levels": {"hgt500mb": {"value": 5640, "valid_time_utc": stamp,
                                                "source": "NWSTG GTS TEMP"}}}]
        merged = combine_soundings([], [], previous, now)
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["source"], "NWSTG GTS TEMP")

    def test_observations_older_than_window_are_removed(self):
        now = datetime(2026, 11, 28, 13, 0, tzinfo=timezone.utc)
        old = (now - timedelta(days=50)).isoformat().replace("+00:00", "Z")
        row = {"sounding_id": "TUM00017064-2026100900", "nominal_time_utc": old,
               "levels": {"hgt500mb": {"value": 5600, "source": "NOAA IGRA 2.2"}}}
        self.assertEqual(combine_soundings([], [row], [], now), [])


if __name__ == "__main__":
    unittest.main()
