#!/usr/bin/env python3
"""Saatlik RINEX 3 gözlem dosyalarını tek dosyada birleştirir (RTKLIB ikinci gözlem dosyasını baz istasyonu sayar).

Kullanım: merge_obs.py <çıkış.rnx> <saatlik dosyalar...>
Başlık ilk dosyadan alınır; gözlem türleri farklı olan dosyalar atlanır.
"""
import sys


def split(path):
    with open(path, encoding="ascii", errors="replace") as f:
        lines = f.readlines()
    for i, line in enumerate(lines):
        if line[60:73] == "END OF HEADER":
            return lines[: i + 1], lines[i + 1 :]
    raise ValueError(f"başlık sonu yok: {path}")


def obs_types(header):
    return "".join(l[:60] for l in header if l[60:79].startswith("SYS / # / OBS TYPES"))


def merge(out, paths):
    paths = sorted(paths)
    header, body = split(paths[0])
    kinds = obs_types(header)
    skipped = []
    with open(out, "w", encoding="ascii") as f:
        f.writelines(l for l in header if not l[60:].startswith("TIME OF LAST OBS"))
        f.writelines(body)
        for p in paths[1:]:
            h, b = split(p)
            if obs_types(h) != kinds:
                skipped.append(p)
                continue
            f.writelines(b)
    return skipped


if __name__ == "__main__":
    skipped = merge(sys.argv[1], sys.argv[2:])
    for p in skipped:
        print(f"gözlem türleri farklı, atlandı: {p}", file=sys.stderr)
