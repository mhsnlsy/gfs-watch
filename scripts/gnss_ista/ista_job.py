#!/usr/bin/env python3
"""ISTA (IGS İstanbul) istasyonundan zenit toplam gecikmesi (ZTD) ve VTEC hesaplayıp siteye gönderir.

Kullanım:
  ista_job.py prelim            # son 24 saatin verisi, en yeni ultra-hızlı IGS yörüngesi (ön değer)
  ista_job.py final [YYYY-MM-DD] # hızlı IGS ürünleriyle (yaklaşık bir gün gecikmeli) kesin değer
Ortam: GNSS_INGEST_URL, GNSS_INGEST_TOKEN (yoksa yalnızca yazdırır), GNSS_WORK (çalışma klasörü).
"""
import datetime as dt
import gzip
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

import hatanaka

import merge_obs
import tec

ARCHIVE = "https://igs.bkg.bund.de/root_ftp/IGS"
STATION = "ISTA00TUR"
# ISTA işaret noktası (IGS hızlı ürünleriyle 10 Aralık 2026 statik PPP çözümü, ITRF20 çerçevesi, ~1 cm)
ISTA_XYZ = (4208829.9084, 2334850.6741, 4171267.4428)
ANT_DELTA_UP = 0.0610
HERE = os.path.dirname(os.path.abspath(__file__))
GPS_EPOCH = dt.datetime(1980, 1, 6)
UA = {"User-Agent": "gfs-watch-gnss/1.0"}


def gps_week(day):
    return (day - GPS_EPOCH).days // 7


class NotReady(Exception):
    """Gereken ürün arşivde henüz yok; iş hatasız biter, bir sonraki çalışmada yeniden denenir."""


def fetch(url, path, gz=True, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=90) as r:
                data = r.read()
            break
        except urllib.error.HTTPError as e:
            if e.code == 404 or attempt == tries - 1:
                raise
        except Exception:
            if attempt == tries - 1:
                raise
        time.sleep(5 * (attempt + 1))
    with open(path, "wb") as f:
        f.write(gzip.decompress(data) if gz else data)
    return path


def listing(url):
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read().decode("utf-8", "replace")
    except Exception:
        return ""


def fetch_obs(work, hours):
    """Saatlik gözlem dosyalarını indirir; eksik saatleri atlar. Birleştirilmiş dosya yolunu döndürür."""
    paths = []
    for t in hours:
        name = f"{STATION}_R_{t:%Y%j%H}00_01H_30S_MO.crx.gz"
        crx = os.path.join(work, name[:-3])
        try:
            fetch(f"{ARCHIVE}/nrt/{t:%j}/{t:%H}/{name}", crx)
            paths.append(hatanaka.decompress_on_disk(crx, delete=True))
        except Exception as e:
            print(f"gözlem yok {t:%Y-%m-%d %H}: {e}", file=sys.stderr)
    if len(paths) < max(6, len(hours) // 2):
        raise SystemExit(f"yetersiz gözlem: {len(paths)}/{len(hours)} saat")
    out = os.path.join(work, "obs.rnx")
    merge_obs.merge(out, [str(p) for p in paths])
    return out, len(paths)


def fetch_nav(work, days):
    out = os.path.join(work, "brdc.nav")
    with open(out, "wb") as f:
        for i, d in enumerate(days):
            p = os.path.join(work, f"brdc{i}.nav")
            fetch(f"{ARCHIVE}/BRDC/{d:%Y}/{d:%j}/BRDC00WRD_R_{d:%Y%j}0000_01D_MN.rnx.gz", p)
            with open(p, "rb") as g:
                data = g.read()
            if i:  # sonraki dosyaların başlığını at
                data = data[data.index(b"END OF HEADER") :].split(b"\n", 1)[1]
            f.write(data)
    return out


def latest_ultra(work, start, end):
    """Penceredeki saatleri kapsayan en yeni IGS ultra-hızlı yörüngesini bulur (ilk 24 saat gözlem, sonrası tahmin)."""
    names = []
    for wk in (gps_week(end), gps_week(end) - 1):
        html = listing(f"{ARCHIVE}/products/{wk}/")
        names += [(wk, n) for n in set(re.findall(r"IGS0OPSULT_(\d{11})_02D_15M_ORB\.SP3\.gz", html))]
    best = None
    for wk, stamp in names:
        t0 = dt.datetime.strptime(stamp, "%Y%j%H%M")
        if t0 <= start and t0 + dt.timedelta(hours=48) >= end and (best is None or t0 > best[1]):
            best = (wk, t0, stamp)
    if not best:
        raise NotReady("uygun ultra-hızlı yörünge yok")
    wk, t0, stamp = best
    path = fetch(f"{ARCHIVE}/products/{wk}/IGS0OPSULT_{stamp}_02D_15M_ORB.SP3.gz", os.path.join(work, "ult.sp3"))
    return [path], f"IGS ultra-hızlı {t0:%Y-%m-%d %H}:00"


def rapid(work, days):
    files = []
    for d in days:
        wk = gps_week(d)
        stamp = f"{d:%Y%j}0000"
        for kind, ext in (("15M_ORB", "SP3"), ("05M_CLK", "CLK")):
            url = f"{ARCHIVE}/products/{wk}/IGS0OPSRAP_{stamp}_01D_{kind}.{ext}.gz"
            try:
                files.append(fetch(url, os.path.join(work, f"rap{stamp}.{ext.lower()}")))
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    raise NotReady(f"hızlı IGS ürünü henüz yok: {d:%Y-%m-%d} {kind}")
                raise
    return files, "IGS hızlı"


def write_conf(path, precise_clock):
    with open(os.path.join(HERE, "ppp.conf"), encoding="ascii") as f:
        base = f.read()
    over = {
        "pos1-posmode": "ppp-fixed",
        "pos1-sateph": "precise",
        "pos1-posopt1": "on",
        "pos1-navsys": "1",
        "ant1-postype": "xyz",
        "file-satantfile": os.path.join(HERE, "igs20.atx"),
        "file-rcvantfile": os.path.join(HERE, "igs20.atx"),
    }
    lines = []
    for line in base.splitlines():
        key = line.split("=", 1)[0].strip()
        lines.append(f"{key}={over.pop(key)}" if key in over else line)
    lines += [f"{k}={v}" for k, v in over.items()]
    lines += [f"ant1-pos1={ISTA_XYZ[0]}", f"ant1-pos2={ISTA_XYZ[1]}", f"ant1-pos3={ISTA_XYZ[2]}",
              "ant1-antdele=0", "ant1-antdeln=0", f"ant1-antdelu={ANT_DELTA_UP}"]
    with open(path, "w", encoding="ascii") as f:
        f.write("\n".join(lines) + "\n")


def parse_trop(stat_path):
    """RTKLIB durum dosyasındaki $TROP satırları: [(zaman, ztd_m, sigma_m)]."""
    out = []
    with open(stat_path, encoding="ascii", errors="replace") as f:
        for line in f:
            if not line.startswith("$TROP"):
                continue
            p = line.strip().split(",")
            t = GPS_EPOCH + dt.timedelta(weeks=int(p[1]), seconds=float(p[2]))
            out.append((t, float(p[5]), float(p[6])))
    return out


def gps_to_utc(t):
    return t - dt.timedelta(seconds=18)


def run_ztd(work, obs, nav, products, start, end):
    conf = os.path.join(work, "ppp.conf")
    write_conf(conf, True)
    pos = os.path.join(work, "ztd.pos")
    cmd = ["rnx2rtkp", "-k", conf, "-ts", f"{start:%Y/%m/%d %H:%M:%S}", "-te", f"{end:%Y/%m/%d %H:%M:%S}",
           "-o", pos, obs, nav] + products
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return parse_trop(pos + ".stat")


def slots(series, every_s=900):
    return [(t, v, s) for t, v, s in series if (t - GPS_EPOCH).total_seconds() % every_s == 0]


def iso(t):
    return t.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_points(ztd, vtec_nodes, keep_from):
    points = {}
    for t, v, s in slots(ztd):
        u = gps_to_utc(t)
        u = u.replace(second=0) + dt.timedelta(minutes=1) if u.second else u  # 18 sn kaymayı 15 dakikalık aralığa yuvarla
        u = u - dt.timedelta(minutes=u.minute % 15)
        if u >= keep_from and s < 0.05:
            points[u] = {"t": iso(u), "ztd_m": round(v, 4), "ztd_sigma_m": round(s, 4)}
    nodes = sorted(vtec_nodes)
    for (t0, v0), (t1, v1) in zip(nodes, nodes[1:]):
        t = t0
        while t < t1:
            frac = (t - t0).total_seconds() / (t1 - t0).total_seconds()
            points.setdefault(t, {"t": iso(t)})["vtec_tecu"] = round(v0 + frac * (v1 - v0), 2)
            t += dt.timedelta(minutes=15)
    return [points[k] for k in sorted(points)]


def post(payload):
    url = os.environ.get("GNSS_INGEST_URL")
    token = os.environ.get("GNSS_INGEST_TOKEN")
    body = json.dumps(payload).encode()
    if not url or not token:
        print("gönderim adresi yok; yalnızca yazdırılıyor")
        return
    req = urllib.request.Request(url, data=body, method="POST", headers={
        **UA, "Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=60) as r:
        print("gönderildi:", r.status, r.read()[:300].decode("utf-8", "replace"))


def main():
    mode = sys.argv[1]
    work = os.environ.get("GNSS_WORK", "work")
    os.makedirs(work, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    if mode == "prelim":
        end = now  # son tamamlanmış saatin sonu
        start = end - dt.timedelta(hours=24)
        hours = [start + dt.timedelta(hours=k) for k in range(24)]
        obs, nhours = fetch_obs(work, hours)
        nav = fetch_nav(work, sorted({start.date(), (end - dt.timedelta(seconds=1)).date()}))
        ztd_start = end - dt.timedelta(hours=12)
        products, source = latest_ultra(work, ztd_start, end)
        keep_from = end - dt.timedelta(hours=6)
        quality = "on"
    elif mode == "final":
        day = dt.datetime.strptime(sys.argv[2], "%Y-%m-%d") if len(sys.argv) > 2 else now.replace(hour=0) - dt.timedelta(days=1)
        start = day - dt.timedelta(hours=3)
        end = day + dt.timedelta(days=1)
        hours = [start + dt.timedelta(hours=k) for k in range(27)]
        obs, nhours = fetch_obs(work, hours)
        nav = fetch_nav(work, [day - dt.timedelta(days=1), day])
        ztd_start = start
        products, source = rapid(work, [day - dt.timedelta(days=1), day])
        keep_from = day
        quality = "kesin"
    else:
        raise SystemExit("mod: prelim | final")
    ztd = run_ztd(work, obs, nav, products, ztd_start, end)
    vt = tec.solve_vtec(ISTA_XYZ, tec.read_obs(obs), tec.read_nav(nav), start, end)
    vtec_nodes = [(t, v) for t, v in vt["nodes"] if t >= keep_from - (dt.timedelta(hours=18) if mode == "prelim" else dt.timedelta(0))]
    points = build_points(ztd, vtec_nodes, keep_from)
    payload = {
        "station": "ISTA00TUR",
        "quality": quality,
        "orbit_source": source,
        "window_start_utc": iso(start),
        "window_end_utc": iso(end),
        "hours_used": nhours,
        "vtec": {k: (round(v, 2) if isinstance(v, float) else v) for k, v in vt.items() if k != "nodes"},
        "points": points,
    }
    print(json.dumps({k: v for k, v in payload.items() if k != "points"}, ensure_ascii=False))
    for p in points[-8:]:
        print(p)
    if not points:
        raise SystemExit("hesaplanan nokta yok")
    post(payload)


if __name__ == "__main__":
    try:
        main()
    except NotReady as e:
        print(f"::notice::{e}")
