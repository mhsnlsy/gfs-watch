#!/usr/bin/env python3
"""ISTA'nın çift frekanslı GPS gözlemlerinden istasyon üstündeki dikey toplam elektron içeriğini (VTEC) hesaplar.

Yöntem: her uydu yayı için geometriden bağımsız faz (L1-L2) kodla (P2-P1) hizalanır, uydu grup gecikmesi
yayın efemerisindeki TGD ile düzeltilir; alıcı gecikmesi ve saatlik düğümlerdeki VTEC (enlem/boylam eğimiyle)
tek katmanlı (450 km) modelle en küçük kareler çözümünden birlikte bulunur.
"""
import datetime as dt
import math

import numpy as np

C = 299792458.0
F1 = 1575.42e6
F2 = 1227.60e6
GAMMA = (F1 / F2) ** 2
L1W = C / F1
L2W = C / F2
M_PER_TECU = 40.3e16 * (1 / F2**2 - 1 / F1**2)  # P2-P1'de 1 TECU = ~0,105 m
RE = 6371e3
H_ION = 450e3
GPS_EPOCH = dt.datetime(1980, 1, 6)

CODE1 = ("C1W", "C1C")
CODE2 = ("C2W", "C2L", "C2X", "C2S")
PHASE1 = ("L1W", "L1C")
PHASE2 = ("L2W", "L2L", "L2X", "L2S")


def _num(field):
    field = field[:14].strip()
    return float(field) if field else None


def read_obs(path):
    """RINEX 3 gözlem dosyasından GPS kod/faz değerlerini okur: {(zaman, uydu): (P1, P2, L1m, L2m)}."""
    out = {}
    types = []
    with open(path, encoding="ascii", errors="replace") as f:
        cont = 0
        for line in f:
            if line[60:79].startswith("SYS / # / OBS TYPES"):
                if line[0] == "G":
                    cont = int(line[3:6])
                    types = line[7:60].split()
                elif line[0] == " " and cont and len(types) < cont:
                    types += line[7:60].split()
            if line[60:73] == "END OF HEADER":
                break
        def pick(names):
            for n in names:
                if n in types:
                    return types.index(n)
            return None
        ip1, ip2, il1, il2 = pick(CODE1), pick(CODE2), pick(PHASE1), pick(PHASE2)
        if None in (ip1, ip2, il1, il2):
            raise ValueError(f"GPS çift frekans gözlem türleri yok: {types}")
        t = None
        for line in f:
            if line.startswith(">"):
                p = line[1:].split()
                sec = float(p[5])
                t = dt.datetime(int(p[0]), int(p[1]), int(p[2]), int(p[3]), int(p[4])) + dt.timedelta(seconds=sec)
                if int(p[6]) > 1:
                    t = None
                continue
            if t is None or line[0] != "G":
                continue
            body = line[3:].rstrip("\n")
            def val(i):
                return _num(body[16 * i : 16 * i + 16]) if len(body) >= 16 * i + 1 else None
            p1, p2, l1, l2 = val(ip1), val(ip2), val(il1), val(il2)
            if None in (p1, p2, l1, l2):
                continue
            out[(t, line[:3])] = (p1, p2, l1 * L1W, l2 * L2W)
    return out


def read_nav(path):
    """RINEX 3 karma yayın efemerisinden GPS yörünge parametrelerini ve TGD'yi okur."""
    ephs = {}
    with open(path, encoding="ascii", errors="replace") as f:
        for line in f:
            if line[60:73] == "END OF HEADER":
                break
        lines = f.readlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        sys_ = line[0]
        n = {"G": 8, "E": 8, "J": 8, "C": 8, "I": 8, "R": 4, "S": 4}.get(sys_)
        if n is None:
            i += 1
            continue
        if sys_ == "G":
            block = lines[i : i + n]
            vals = [line[23 + 19 * k : 42 + 19 * k] for k in range(3)]
            for b in block[1:]:
                vals += [b[4 + 19 * k : 23 + 19 * k] for k in range(4)]
            try:
                v = [float(x.replace("D", "E")) if x.strip() else 0.0 for x in vals]
                toc = dt.datetime(int(line[4:8]), int(line[9:11]), int(line[12:14]), int(line[15:17]), int(line[18:20]), int(line[21:23]))
                ephs.setdefault(line[:3], []).append((toc, v))
            except ValueError:
                pass
        i += n
    return ephs


def sat_position(v, t):
    """Yayın efemerisinden ECEF uydu konumu (m). v: read_nav değerleri (af0 af1 af2 ile başlar)."""
    mu = 3.986005e14
    we = 7.2921151467e-5
    (af0, af1, af2, iode, crs, dn, m0, cuc, e, cus, sqa, toe, cic, om0, cis, i0, crc, w, omd, idot) = v[:20]
    a = sqa * sqa
    wk_sec = (t - GPS_EPOCH).total_seconds() % 604800
    tk = wk_sec - toe
    if tk > 302400:
        tk -= 604800
    elif tk < -302400:
        tk += 604800
    n = math.sqrt(mu / a**3) + dn
    m = m0 + n * tk
    ek = m
    for _ in range(10):
        ek = m + e * math.sin(ek)
    nu = math.atan2(math.sqrt(1 - e * e) * math.sin(ek), math.cos(ek) - e)
    phi = nu + w
    u = phi + cus * math.sin(2 * phi) + cuc * math.cos(2 * phi)
    r = a * (1 - e * math.cos(ek)) + crs * math.sin(2 * phi) + crc * math.cos(2 * phi)
    inc = i0 + idot * tk + cis * math.sin(2 * phi) + cic * math.cos(2 * phi)
    om = om0 + (omd - we) * tk - we * toe
    x, y = r * math.cos(u), r * math.sin(u)
    return (x * math.cos(om) - y * math.cos(inc) * math.sin(om), x * math.sin(om) + y * math.cos(inc) * math.cos(om), y * math.sin(inc))


def tgd_of(v):
    return v[25] if len(v) > 25 else 0.0


def ecef_to_geodetic(x, y, z):
    a, f = 6378137.0, 1 / 298.257223563
    e2 = f * (2 - f)
    lon = math.atan2(y, x)
    p = math.hypot(x, y)
    lat = math.atan2(z, p * (1 - e2))
    for _ in range(6):
        n = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
        h = p / math.cos(lat) - n
        lat = math.atan2(z, p * (1 - e2 * n / (n + h)))
    return lat, lon, h


def azel(rcv, sat):
    lat, lon, _ = ecef_to_geodetic(*rcv)
    dx = [s - r for s, r in zip(sat, rcv)]
    e = -math.sin(lon) * dx[0] + math.cos(lon) * dx[1]
    n = -math.sin(lat) * math.cos(lon) * dx[0] - math.sin(lat) * math.sin(lon) * dx[1] + math.cos(lat) * dx[2]
    u = math.cos(lat) * math.cos(lon) * dx[0] + math.cos(lat) * math.sin(lon) * dx[1] + math.sin(lat) * dx[2]
    return math.atan2(e, n), math.atan2(u, math.hypot(e, n))


def ipp(lat, lon, az, el):
    """Tek katman delinme noktası ve eğik/dikey eşleme katsayısı."""
    psi = math.pi / 2 - el - math.asin(RE / (RE + H_ION) * math.cos(el))
    plat = math.asin(math.sin(lat) * math.cos(psi) + math.cos(lat) * math.sin(psi) * math.cos(az))
    plon = lon + math.asin(math.sin(psi) * math.sin(az) / math.cos(plat))
    mf = 1 / math.sqrt(1 - (RE / (RE + H_ION) * math.cos(el)) ** 2)
    return plat, plon, mf


def level_arcs(series, max_gap_s=90, slip_m=0.3, min_len=20):
    """Bir uydunun (t, P2-P1, L1m-L2m, ağırlık) dizisini yaylara böler; fazı koda hizalar. [(t, stec_m), ...]"""
    arcs, cur = [], []
    prev = None
    for row in series:
        t, pg, lg, _w = row
        if prev is not None and ((t - prev[0]).total_seconds() > max_gap_s or abs(lg - prev[2]) > slip_m):
            arcs.append(cur)
            cur = []
        cur.append(row)
        prev = row
    arcs.append(cur)
    out = []
    for arc in arcs:
        if len(arc) < min_len:
            continue
        w = np.array([r[3] for r in arc])
        d = np.array([r[1] - r[2] for r in arc])
        offset = float(np.sum(w * d) / np.sum(w))
        out += [(r[0], r[2] + offset) for r in arc]
    return out


def solve_vtec(rcv_xyz, obs, ephs, start, end, node_s=3600, elmask_deg=20.0, step_s=300):
    """VTEC düğüm değerleri (TECU) ve alıcı gecikmesini (TECU) çözer."""
    lat, lon, _ = ecef_to_geodetic(*rcv_xyz)
    by_sat = {}
    for (t, sat), (p1, p2, l1m, l2m) in obs.items():
        if t < start or t > end:
            continue
        by_sat.setdefault(sat, []).append((t, p2 - p1, l1m - l2m))
    rows = []
    for sat, ser in by_sat.items():
        if sat not in ephs:
            continue
        ser.sort()
        tgd = float(np.median([tgd_of(v) for _, v in ephs[sat]]))
        sat_bias_m = C * tgd * (GAMMA - 1)
        enriched = []
        for t, pg, lg in ser:
            toc, v = min(ephs[sat], key=lambda e: abs((e[0] - t).total_seconds()))
            if abs((toc - t).total_seconds()) > 4 * 3600:
                continue
            az, el = azel(rcv_xyz, sat_position(v, t))
            if el < math.radians(elmask_deg):
                continue
            enriched.append((t, pg - sat_bias_m, lg, math.sin(el) ** 2, az, el))
        leveled = level_arcs([(t, pg, lg, w) for t, pg, lg, w, _, _ in enriched])
        geo = {r[0]: (r[4], r[5]) for r in enriched}
        for t, stec_m in leveled:
            if (t - start).total_seconds() % step_s:
                continue
            az, el = geo[t]
            plat, plon, mf = ipp(lat, lon, az, el)
            rows.append((t, stec_m / M_PER_TECU, mf, math.degrees(plat - lat), math.degrees(plon - lon), sat))
    if len(rows) < 50:
        raise ValueError(f"VTEC için yeterli gözlem yok ({len(rows)})")
    total = (end - start).total_seconds()
    nodes = int(math.ceil(total / node_s)) + 1
    npar = 3 * nodes + 1
    a = np.zeros((len(rows), npar))
    y = np.zeros(len(rows))
    for k, (t, stec, mf, dlat, dlon, _sat) in enumerate(rows):
        x = (t - start).total_seconds() / node_s
        j = min(int(x), nodes - 2)
        frac = x - j
        for jj, wgt in ((j, 1 - frac), (j + 1, frac)):
            a[k, 3 * jj] = mf * wgt
            a[k, 3 * jj + 1] = mf * wgt * dlat
            a[k, 3 * jj + 2] = mf * wgt * dlon
        a[k, -1] = 1.0
        y[k] = stec
    # Gradyanlar ve ardışık düğümler için hafif düzgünleştirme (tek istasyonda çözüm kararlı kalsın).
    reg = []
    for j in range(nodes):
        for c, s in ((1, 0.2), (2, 0.2)):
            r = np.zeros(npar); r[3 * j + c] = 1 / s; reg.append((r, 0.0))
        if j + 1 < nodes:
            r = np.zeros(npar); r[3 * j] = -1 / 5.0; r[3 * (j + 1)] = 1 / 5.0; reg.append((r, 0.0))
    a = np.vstack([a] + [r for r, _ in reg])
    y = np.concatenate([y, [v for _, v in reg]])
    sol, *_ = np.linalg.lstsq(a, y, rcond=None)
    resid = y[: len(rows)] - a[: len(rows)] @ sol
    vtec = [(start + dt.timedelta(seconds=j * node_s), float(sol[3 * j])) for j in range(nodes)]
    return {
        "nodes": vtec,
        "receiver_bias_tecu": float(sol[-1]),
        "rms_tecu": float(np.sqrt(np.mean(resid**2))),
        "observations": len(rows),
        "satellites": len({r[5] for r in rows}),
    }
