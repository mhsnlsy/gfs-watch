"""Offline test: Telegram / briefing precipitation comes from ECMWF, GFS payload stays untouched."""
from __future__ import annotations

import ast
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "main.py").read_text(encoding="utf-8")
WANTED = {"_meteopt_number", "ecmwf_precip_by_local_key", "fetch_ecmwf_precipitation", "overlay_ecmwf_precipitation"}


class FakeResponse:
    def __init__(self, document):
        self.document = document

    def raise_for_status(self):
        pass

    def json(self):
        return self.document


class FakeRequests:
    def __init__(self, documents):
        self.documents = documents
        self.calls = []

    def get(self, url, params=None, **_):
        self.calls.append((url, dict(params or {})))
        document = self.documents.get(params["date"] + params["run"])
        if document is None:
            raise RuntimeError("HTTP 404")
        return FakeResponse(document)


def load(fake):
    tree = ast.parse(SOURCE)
    nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in WANTED]
    nodes.append(next(n for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "ECMWF_PRECIP_MIN_HOURS"))
    assert {n.name for n in nodes if isinstance(n, ast.FunctionDef)} == WANTED
    scope = {
        "datetime": datetime, "timedelta": timedelta, "timezone": timezone, "TR_TZ": ZoneInfo("Europe/Istanbul"),
        "LAT": 41.09, "LON": 28.94, "requests": fake, "math": math,
    }
    exec(compile(ast.Module(body=nodes, type_ignores=[]), "main_excerpt", "exec"), scope)
    return scope


def doc(run, hours, rain):
    return {"run": run, "steps": {"values": [0] + list(hours)}, "data": {"apcp": {"values": [0] + list(rain)}}}


hours = list(range(3, 133, 3))
rain = [0.0] * len(hours)
rain[3] = 2.5   # +12 h
rain[4] = 0.4   # +15 h
now = datetime(2026, 12, 9, 15, 0, tzinfo=timezone.utc)
fake = FakeRequests({"2026120912": doc("2026120912", hours, rain)})
scope = load(fake)

result = scope["fetch_ecmwf_precipitation"](now)
assert result and result["run_dt"] == datetime(2026, 12, 9, 12, tzinfo=timezone.utc), result
assert fake.calls[0][0] == "https://api.meteopt.com/ecmwf/json"
assert fake.calls[0][1]["date"] == "20261209" and fake.calls[0][1]["run"] == "12"
# +12 h after the 12Z run = 00:00 UTC on the 10th = 03:00 Istanbul-local key.
assert result["precip"]["2026-12-10T03:00"] == 2.5
assert result["precip"]["2026-12-10T06:00"] == 0.4

# Overlay: ECMWF values replace GFS values in copies; the original payload is untouched.
timeline = {
    "2026-12-10T03:00": {"step_hour": 15, "temp": 5.0, "precip": 9.9},
    "2026-12-10T06:00": {"step_hour": 18, "temp": 5.0, "precip": 9.9},
}
daily = {"time": ["2026-12-10"], "precip_sum": [19.8], "temp_max": [6.0]}
new_timeline, new_daily = scope["overlay_ecmwf_precipitation"](timeline, daily, result)
assert new_timeline["2026-12-10T03:00"]["precip"] == 2.5
assert new_timeline["2026-12-10T03:00"]["temp"] == 5.0
assert new_daily["precip_sum"] == [2.9] and new_daily["temp_max"] == [6.0]
assert timeline["2026-12-10T03:00"]["precip"] == 9.9 and daily["precip_sum"] == [19.8]
# Uncovered points never mix GFS into the ECMWF series.
timeline["2027-02-01T03:00"] = {"step_hour": 3, "temp": 1.0, "precip": 7.0}
assert scope["overlay_ecmwf_precipitation"](timeline, daily, result)[0]["2027-02-01T03:00"]["precip"] is None

# Without ECMWF the inputs come back unchanged and the caller labels the fallback.
assert scope["overlay_ecmwf_precipitation"](timeline, daily, None) == (timeline, daily)

# The newest run is not ready: fall back to the previous 12-hour cycle.
fake = FakeRequests({"2026120900": doc("2026120900", hours, rain)})
scope = load(fake)
result = scope["fetch_ecmwf_precipitation"](now)
assert result and result["run_dt"] == datetime(2026, 12, 9, 0, tzinfo=timezone.utc)
assert [call[1]["run"] for call in fake.calls] == ["12", "00"]

# An incomplete run (short horizon) is rejected.
fake = FakeRequests({"2026120912": doc("2026120912", hours[:10], rain[:10]), "2026120900": doc("2026120900", hours[:10], rain[:10])})
assert load(fake)["fetch_ecmwf_precipitation"](now) is None

# main.py wires the overlay into the report and records the source.
assert "timeline, daily = overlay_ecmwf_precipitation(timeline, daily, ecmwf_precip)" in SOURCE
assert '"precipitation_source"' in SOURCE
print("ECMWF precipitation overlay (Telegram + briefing) passed.")
