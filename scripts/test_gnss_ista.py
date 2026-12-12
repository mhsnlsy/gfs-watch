#!/usr/bin/env python3
"""ISTA uydu ölçümü betiklerinin çevrimdışı testleri (ağ, RTKLIB ve hatanaka gerekmez)."""
import datetime as dt
import math
import os
import sys
import tempfile
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "gnss_ista"))
sys.modules.setdefault("hatanaka", types.ModuleType("hatanaka"))

import ista_job  # noqa: E402
import merge_obs  # noqa: E402
import tec  # noqa: E402

GPS = dt.datetime(1980, 1, 6)

# ---- $TROP satırları ----
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "x.pos.stat")
    with open(p, "w") as f:
        f.write("$POS,2400,100.000,5,1,2,3\n$TROP,2400,345618.000,5,1,2.4123,0.0051\n$TROP,2400,346518.000,5,1,2.4201,0.0049\n")
    trop = ista_job.parse_trop(p)
assert len(trop) == 2
assert trop[0][0] == GPS + dt.timedelta(weeks=2400, seconds=345618)
assert abs(trop[0][1] - 2.4123) < 1e-9 and abs(trop[0][2] - 0.0051) < 1e-9

# ---- 15 dakikalık noktalar: 18 sn GPS-UTC farkı yuvarlanır, VTEC düğümleri doğrusal ara değerlenir ----
t0 = dt.datetime(2026, 12, 12, 6, 0, 18)  # GPS zamanı = 06:00:00 UTC
gps_slot = t0 - dt.timedelta(seconds=(t0 - GPS).total_seconds() % 900)
ztd = [(gps_slot, 2.41, 0.004), (gps_slot + dt.timedelta(minutes=15), 2.42, 0.2)]
nodes = [(dt.datetime(2026, 12, 12, 6), 10.0), (dt.datetime(2026, 12, 12, 7), 14.0)]
pts = ista_job.build_points(ztd, nodes, dt.datetime(2026, 12, 12, 5))
by_t = {p["t"]: p for p in pts}
assert all(p["t"].endswith(("00:00Z", "15:00Z", "30:00Z", "45:00Z")) for p in pts), pts
assert len(pts) == 4, pts
assert by_t["2026-12-12T06:30:00Z"]["vtec_tecu"] == 12.0
assert sum(1 for p in pts if "ztd_m" in p) == 1, "high-sigma ZTD point is dropped"

# ---- Saatlik RINEX gözlem dosyalarını birleştirme ----
HDR = ("     3.04           OBSERVATION DATA    M                   RINEX VERSION / TYPE\n"
       "G    4 C1C L1C C2W L2W                                      SYS / # / OBS TYPES\n"
       "  2026    12    12     6     0    0.0000000     GPS         TIME OF FIRST OBS\n"
       "  2026    12    12     6    59   30.0000000     GPS         TIME OF LAST OBS\n"
       "                                                            END OF HEADER\n")
OTHER = HDR.replace("G    4 C1C L1C C2W L2W", "G    2 C1C L1C        ")
with tempfile.TemporaryDirectory() as d:
    a, b, c, out = (os.path.join(d, n) for n in ("a.rnx", "b.rnx", "c.rnx", "m.rnx"))
    open(a, "w").write(HDR + "> 2026 12 12  6  0  0.0000000  0  1\nG01 1\n")
    open(b, "w").write(HDR + "> 2026 12 12  7  0  0.0000000  0  1\nG01 2\n")
    open(c, "w").write(OTHER + "> 2026 12 12  8  0  0.0000000  0  1\nG01 3\n")
    skipped = merge_obs.merge(out, [a, b, c])
    text = open(out).read()
assert skipped == [c], skipped
assert text.count("END OF HEADER") == 1 and "TIME OF LAST OBS" not in text
assert text.count("> 2026") == 2

# ---- İyonosfer: yay hizalama ve tek katman geometrisi ----
base = dt.datetime(2026, 12, 12, 6)
series = [(base + dt.timedelta(seconds=30 * i), 2.0 + 0.001 * i, 5.0 + 0.001 * i, 1.0) for i in range(30)]
series += [(base + dt.timedelta(seconds=30 * i), 2.0 + 0.001 * i, 9.0 + 0.001 * i, 1.0) for i in range(30, 60)]  # faz kayması
lev = tec.level_arcs(series)
assert len(lev) == 60
assert all(abs(v - (2.0 + 0.001 * i)) < 1e-9 for i, (_, v) in enumerate(lev)), "phase levelled to code per arc"
assert abs(tec.M_PER_TECU - 0.105) < 0.001
lat, lon, h = tec.ecef_to_geodetic(*ista_job.ISTA_XYZ)
lat, lon = math.degrees(lat), math.degrees(lon)
assert abs(lat - 41.1044) < 0.001 and abs(lon - 29.0193) < 0.001 and abs(h - 147.2) < 1.0, (lat, lon, h)
print("gnss ista python ok")
