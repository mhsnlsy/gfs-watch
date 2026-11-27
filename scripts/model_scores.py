#!/usr/bin/env python3
"""GFS vs ECMWF forecast-score archive and scores (MeteoPT point data).

MeteoPT serves only the newest model run (its date/run parameters are ignored),
so this script archives each 00Z run once and verifies every archived run against
the *same model's own analysis*, approximated by the +6 h step of the 00Z run
that starts on the verifying day (analysis proxy at 06Z).

For lead 24*k, forecast = run D at step 6+24k, analysis = run D+k at step 6.
Scores per model/variable/lead: ACC (anomaly correlation, anomalies relative to
the mean analysis of the verification window), RMSE, bias and sample count n.

Usage: model_scores.py [--no-fetch]   (archive in data/, published scores in site/data/)
"""
from __future__ import annotations

import json
import math
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

LATITUDE = 41.0901
LONGITUDE = 28.9436
LOCATION_NAME = "Eyüpsultan"
MODELS = ("gfs", "ecmwf")
VARIABLES = {
    "hgt500mb": {"label": "500 hPa", "title": "500 hPa jeopotansiyel yükseklik", "unit": "m"},
    "tmp850mb": {"label": "850 hPa", "title": "850 hPa sıcaklık", "unit": "°C"},
    "tmp2m": {"label": "2 m", "title": "2 m sıcaklık", "unit": "°C"},
}
LEADS = [0, 24, 48, 72, 96, 120, 144, 168, 192, 216, 240]
ANALYSIS_STEP = 6          # hours; analysis proxy
WINDOW_DAYS = 90
KEEP_DAYS = 120
MIN_SAMPLES = 5            # fewer pairs than this -> score is withheld (null)
ARCHIVE_PATH = Path("data/model-score-archive.json")
SCORES_PATH = Path("site/data/model-scores.json")
API = "https://api.meteopt.com/{model}/json"


def number(value):
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def run_date(run_id: str):
    return datetime.strptime(run_id[:8], "%Y%m%d").date()


def extract_run(model: str, payload: dict) -> dict | None:
    """Reduce a MeteoPT payload to the 11 verification steps of the 00Z run."""
    run_id = str(payload.get("run") or "")
    if len(run_id) != 10 or not run_id.endswith("00"):
        return None
    steps = [number(v) for v in ((payload.get("steps") or {}).get("values") or [])]
    index = {int(s): i for i, s in enumerate(steps) if s is not None}
    data = payload.get("data") or {}
    values = {}
    for name in VARIABLES:
        series = (data.get(name) or {}).get("values") or []
        row = []
        for lead in LEADS:
            i = index.get(ANALYSIS_STEP + lead)
            row.append(number(series[i]) if i is not None and i < len(series) else None)
        values[name] = row
    if all(v is None for v in values["tmp2m"]):
        return None
    return {"model": model, "run": run_id, "values": values}


def fetch_run(model: str) -> dict | None:
    query = urllib.parse.urlencode({"lat": f"{LATITUDE:.4f}", "lon": f"{LONGITUDE:.4f}", "lang": "en"})
    request = urllib.request.Request(API.format(model=model) + "?" + query, headers={"User-Agent": "GFS-Watch/1.0"})
    with urllib.request.urlopen(request, timeout=40) as response:
        return extract_run(model, json.loads(response.read().decode("utf-8")))


def merge_archive(archive: dict, entries: list, today=None) -> dict:
    runs = {(r["model"], r["run"]): r for r in archive.get("runs", [])}
    for entry in entries:
        if entry:
            runs[(entry["model"], entry["run"])] = entry
    today = today or datetime.now(timezone.utc).date()
    cutoff = today - timedelta(days=KEEP_DAYS)
    kept = [r for r in runs.values() if run_date(r["run"]) >= cutoff]
    kept.sort(key=lambda r: (r["model"], r["run"]))
    return {"schema": "model-score-archive.v1", "runs": kept}


def score_pairs(pairs):
    """pairs: [(forecast, analysis)], climatology: mean analysis over the window."""
    n = len(pairs)
    if n < MIN_SAMPLES:
        return {"acc": None, "rmse": None, "bias": None, "n": n}
    mean_a = sum(a for _, a in pairs) / n
    num = sum((f - mean_a) * (a - mean_a) for f, a in pairs)
    den = math.sqrt(sum((f - mean_a) ** 2 for f, _ in pairs) * sum((a - mean_a) ** 2 for _, a in pairs))
    rmse = math.sqrt(sum((f - a) ** 2 for f, a in pairs) / n)
    bias = sum(f - a for f, a in pairs) / n
    return {"acc": round(num / den, 4) if den > 0 else None, "rmse": round(rmse, 3), "bias": round(bias, 3), "n": n}


def compute_scores(archive: dict, today=None) -> dict:
    today = today or datetime.now(timezone.utc).date()
    cutoff = today - timedelta(days=WINDOW_DAYS)
    by_model = {m: {} for m in MODELS}
    for r in archive.get("runs", []):
        if r["model"] in by_model and run_date(r["run"]) >= cutoff:
            by_model[r["model"]][r["run"][:8]] = r
    out = {"schema": "model-scores.v1",
           "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "location": {"name": LOCATION_NAME, "latitude": LATITUDE, "longitude": LONGITUDE},
           "source": "MeteoPT", "window_days": WINDOW_DAYS, "min_samples": MIN_SAMPLES,
           "verification": "Her modelin kendi analiziyle (00Z çıktısının +6. saati)",
           "leads": LEADS, "variables": VARIABLES, "models": {}, "runs": {}}
    for model, runs in by_model.items():
        days = sorted(runs)
        out["runs"][model] = {"count": len(days), "first": days[0] if days else None, "last": days[-1] if days else None}
        out["models"][model] = {}
        for name in VARIABLES:
            table = {}
            for k, lead in enumerate(LEADS):
                if lead == 0:
                    table["0"] = {"acc": 1.0, "rmse": 0.0, "bias": 0.0, "n": len(days)}
                    continue
                pairs = []
                for day, run in runs.items():
                    target = (datetime.strptime(day, "%Y%m%d").date() + timedelta(days=lead // 24)).strftime("%Y%m%d")
                    verifying = runs.get(target)
                    f = run["values"][name][k]
                    a = verifying["values"][name][0] if verifying else None
                    if f is not None and a is not None:
                        pairs.append((f, a))
                table[str(lead)] = score_pairs(pairs)
            out["models"][model][name] = table
    return out


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def main(argv) -> int:
    archive = load(ARCHIVE_PATH, {"runs": []})
    if "--no-fetch" not in argv:
        entries = []
        for model in MODELS:
            try:
                entries.append(fetch_run(model))
            except Exception as exc:  # one model failing must not drop the other
                print(f"{model}: fetch failed: {exc!r}", file=sys.stderr)
        archive = merge_archive(archive, entries)
        ARCHIVE_PATH.parent.mkdir(parents=True, exist_ok=True)
        ARCHIVE_PATH.write_text(json.dumps(archive, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    scores = compute_scores(archive)
    previous = load(SCORES_PATH, {})
    if {k: v for k, v in previous.items() if k != "generated_at_utc"} == {k: v for k, v in scores.items() if k != "generated_at_utc"}:
        print("Model scores unchanged.")
        return 0
    SCORES_PATH.write_text(json.dumps(scores, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Model scores written:", {m: scores["runs"][m]["count"] for m in MODELS})
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
