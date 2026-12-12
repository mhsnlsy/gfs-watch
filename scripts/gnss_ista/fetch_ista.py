#!/usr/bin/env python3
"""ISTA (IGS, İstanbul) saatlik RINEX gözlem ve yayın efemerisi dosyalarını BKG arşivinden indirir.

Kullanım: fetch_ista.py <çıkış klasörü> <saat sayısı> [bitiş saati UTC, YYYY-MM-DDTHH]
Son tamamlanmış saatten geriye doğru <saat sayısı> kadar saatlik dosya indirir ve açar.
"""
import datetime as dt
import gzip
import os
import subprocess
import sys
import urllib.request

BASE = "https://igs.bkg.bund.de/root_ftp/IGS/nrt"
STATION = "ISTA00TUR"


def hour_files(t):
    d = t.strftime("%j")
    stamp = t.strftime("%Y%j%H00")
    folder = f"{BASE}/{d}/{t:%H}"
    return (
        f"{folder}/{STATION}_R_{stamp}_01H_30S_MO.crx.gz",
        f"{folder}/{STATION}_R_{stamp}_01H_MN.rnx.gz",
    )


def download(url, path):
    req = urllib.request.Request(url, headers={"User-Agent": "gfs-watch-gnss/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    with open(path, "wb") as f:
        f.write(gzip.decompress(data))


def main():
    out = sys.argv[1]
    hours = int(sys.argv[2])
    if len(sys.argv) > 3:
        end = dt.datetime.strptime(sys.argv[3], "%Y-%m-%dT%H")
    else:
        end = dt.datetime.utcnow().replace(minute=0, second=0, microsecond=0) - dt.timedelta(hours=1)
    os.makedirs(out, exist_ok=True)
    got = []
    for k in range(hours):
        t = end - dt.timedelta(hours=k)
        obs_url, nav_url = hour_files(t)
        crx = os.path.join(out, os.path.basename(obs_url)[:-3])
        nav = os.path.join(out, os.path.basename(nav_url)[:-3])
        try:
            download(obs_url, crx)
            download(nav_url, nav)
        except Exception as e:  # saatlik dosya bazen geç gelir ya da hiç gelmez
            print(f"atlandı {t:%Y-%m-%d %H}: {e}", file=sys.stderr)
            for p in (crx, nav):
                if os.path.exists(p):
                    os.remove(p)
            continue
        subprocess.run(["crx2rnx", "-f", "-d", crx], check=True)
        got.append(t)
    print(f"{len(got)}/{hours} saat indirildi; son saat {end:%Y-%m-%d %H}")
    if not got:
        sys.exit(1)


if __name__ == "__main__":
    main()
