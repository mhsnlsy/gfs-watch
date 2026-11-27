import unittest
from datetime import datetime, timezone

from update_igra_observations import (
    STATION_ID,
    build_climatology,
    level_observation,
    make_sounding,
    parse_text,
    validate_climatology,
)


def header_line(year=2026, month=11, day=28, hour=0, release=0, num_levels=2):
    chars = [" "] * 71
    chars[0] = "#"
    chars[1:12] = list(STATION_ID)
    chars[13:17] = list(f"{year:04d}")
    chars[18:20] = list(f"{month:02d}")
    chars[21:23] = list(f"{day:02d}")
    chars[24:26] = list(f"{hour:02d}")
    chars[27:31] = list(f"{release:04d}")
    chars[32:36] = list(f"{num_levels:04d}")
    chars[37:45] = list("ncdc-gts")
    chars[46:54] = list("ncdc-gts")
    chars[55:62] = list(f"{40911:07d}")
    chars[63:71] = list(f"{291558:08d}")
    return "".join(chars)


def data_line(level_type, elapsed, pressure, gph, temp, zflag="B", tflag="B", pflag="B"):
    chars = [" "] * 51
    chars[0] = str(level_type)
    chars[1] = "0"
    chars[3:8] = list(f"{elapsed:5d}")
    chars[9:15] = list(f"{pressure:6d}")
    chars[15] = pflag
    chars[16:21] = list(f"{gph:5d}")
    chars[21] = zflag
    chars[22:27] = list(f"{temp:5d}")
    chars[27] = tflag
    chars[28:33] = list(f"{5000:5d}")
    chars[34:39] = list(f"{100:5d}")
    chars[40:45] = list(f"{270:5d}")
    chars[46:51] = list(f"{100:5d}")
    return "".join(chars)


class IgraParserTests(unittest.TestCase):
    def test_parses_standard_levels_and_uses_level_elapsed_time(self):
        text = "\n".join([
            header_line(hour=0, release=0, num_levels=2),
            data_line(1, 3000, 50000, 5570, -420),
            data_line(1, 1000, 85000, 1450, 72),
        ])
        rows = parse_text(text)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["nominal_hour_utc"], 0)
        self.assertEqual(rows[0]["levels"]["hgt500mb"]["value"], 5570.0)
        self.assertEqual(rows[0]["levels"]["tmp850mb"]["value"], 7.2)
        self.assertEqual(rows[0]["levels"]["hgt500mb"]["valid_time_utc"], "2026-11-28T00:30:00Z")
        self.assertEqual(rows[0]["levels"]["tmp850mb"]["valid_time_utc"], "2026-11-28T00:10:00Z")
        self.assertEqual(rows[0]["levels"]["hgt500mb"]["quality_flag"], "B")

    def test_missing_and_quality_rejected_values_are_not_published(self):
        text = "\n".join([
            header_line(hour=12, release=1200, num_levels=2),
            data_line(1, 1000, 50000, -8888, -300),
            data_line(1, 1500, 85000, 1450, -9999),
        ])
        self.assertEqual(parse_text(text), [])

    def test_non_standard_pressure_type_is_ignored(self):
        text = "\n".join([
            header_line(hour=0, release=0, num_levels=2),
            data_line(2, 1000, 50000, 5570, -420),
            data_line(2, 1500, 85000, 1450, 72),
        ])
        self.assertEqual(parse_text(text), [])

    def test_missing_elapsed_uses_release_time(self):
        text = "\n".join([
            header_line(hour=12, release=1230, num_levels=2),
            data_line(1, -9999, 50000, 5570, -420),
            data_line(1, -8888, 85000, 1450, 72),
        ])
        row = parse_text(text)[0]
        self.assertEqual(row["levels"]["hgt500mb"]["valid_time_utc"], "2026-11-28T12:30:00Z")
        self.assertEqual(row["levels"]["tmp850mb"]["time_basis"], "release")

    def test_00z_release_clock_is_assigned_to_previous_utc_day(self):
        text = "\n".join([
            header_line(hour=0, release=2333, num_levels=2),
            data_line(1, -9999, 50000, 5570, -420),
            data_line(1, -9999, 85000, 1450, 72),
        ])
        row = parse_text(text)[0]
        self.assertEqual(row["nominal_time_utc"], "2026-11-28T00:00:00Z")
        self.assertEqual(row["release_time_utc"], "2026-11-27T23:33:00Z")
        self.assertEqual(row["levels"]["hgt500mb"]["valid_time_utc"], "2026-11-27T23:33:00Z")


    def test_different_flag_or_missing_sentinel_is_excluded(self):
        from update_igra_observations import quality_value
        self.assertIsNone(quality_value(5600, "C", 3000, 7000))
        self.assertIsNone(quality_value(-9999, "B", 3000, 7000))
        self.assertEqual(quality_value(5600, "A", 3000, 7000), 5600.0)

    def test_climatology_requires_all_month_and_synoptic_time_groups(self):
        values = []
        for month in range(1, 13):
            for hour in (0, 12):
                for index in range(30):
                    values.append({
                        "nominal_time_utc": datetime(2000, month, 1, hour, tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"),
                        "nominal_hour_utc": hour,
                        "month_utc": month,
                        "levels": {
                            "hgt500mb": {"value": 5500 + index},
                            "tmp850mb": {"value": 4 + index / 10},
                        },
                    })
        climate = build_climatology(values)
        self.assertTrue(validate_climatology(climate))
        group = climate["groups"]["11"]["12"]
        self.assertEqual(group["hgt500mb"]["n"], 30)
        self.assertEqual(group["hgt500mb"]["mean"], 5514.5)


if __name__ == "__main__":
    unittest.main()
