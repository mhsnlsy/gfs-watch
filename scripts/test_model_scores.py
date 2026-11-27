import sys, unittest
from datetime import date, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import model_scores as ms

STEPS = [3 * i for i in range(1, 49)] + [6 * i for i in range(25, 61)]

def truth(day_index):
    # A synthetic "weather": slow oscillation plus a faster one, so anomalies exist.
    import math
    return 10 * math.sin(day_index / 3.0) + 4 * math.sin(day_index * 1.3)

def synthetic_payload(model, start, index, error):
    """Run at day `index`; value at step s = truth(valid day) + error(model) * lead_days."""
    run = (start + timedelta(days=index)).strftime("%Y%m%d") + "00"
    def series(scale, offset):
        out = []
        for s in STEPS:
            lead_days = (s - ms.ANALYSIS_STEP) / 24
            sign = 1 if round(lead_days * 7 + index) % 2 == 0 else -1
            out.append(offset + scale * (truth(index + lead_days) + sign * error * lead_days))
        return {"values": out}
    return {"run": run, "steps": {"values": STEPS},
            "data": {"hgt500mb": series(20, 5500), "tmp850mb": series(1, 2), "tmp2m": series(1, 8)}}

def archive_for(days, errors=None):
    errors = errors or {"gfs": 1.0, "ecmwf": 0.2}
    start = date(2026, 11, 1)
    runs = []
    for i in range(days):
        for model in ms.MODELS:
            runs.append(ms.extract_run(model, synthetic_payload(model, start, i, errors[model])))
    return {"runs": runs}

def payload(run, base):
    return {"run": run, "steps": {"values": STEPS},
            "data": {"hgt500mb": {"values": [5500 + base] * len(STEPS)}, "tmp850mb": {"values": [base] * len(STEPS)}, "tmp2m": {"values": [base] * len(STEPS)}}}

class ModelScoreTests(unittest.TestCase):
    def test_extract_requires_00z_and_picks_analysis_and_lead_steps(self):
        self.assertIsNone(ms.extract_run("gfs", payload("2026112712", 1)))
        e = ms.extract_run("ecmwf", payload("2026112700", 1))
        self.assertEqual(len(e["values"]["tmp2m"]), len(ms.LEADS))
        self.assertTrue(all(v is not None for v in e["values"]["hgt500mb"]))  # 6h steps exist for both models up to +246

    def test_perfect_forecast_scores_one(self):
        # Forecast identical to the verifying analysis is impossible with a static base,
        # so check the metric directly.
        s = ms.score_pairs([(1, 1), (2, 2), (3, 3), (4, 4), (5, 5), (6, 6)])
        self.assertEqual((s["acc"], s["rmse"], s["bias"], s["n"]), (1.0, 0.0, 0.0, 6))

    def test_withholds_score_below_minimum_samples(self):
        s = ms.score_pairs([(1, 1), (2, 2)])
        self.assertIsNone(s["acc"]); self.assertEqual(s["n"], 2)

    def test_worse_forecast_scores_lower_and_lead_zero_is_one(self):
        arch = archive_for(30)
        out = ms.compute_scores(arch, today=date(2026, 12, 5))
        self.assertEqual(out["models"]["gfs"]["tmp2m"]["0"]["acc"], 1.0)
        gfs, ec = out["models"]["gfs"]["tmp2m"]["48"], out["models"]["ecmwf"]["tmp2m"]["48"]
        self.assertGreater(gfs["rmse"], ec["rmse"])
        self.assertLess(gfs["acc"], ec["acc"])
        self.assertEqual(gfs["n"], 28)  # 30 runs, 2-day lead
        self.assertLess(out["models"]["ecmwf"]["tmp2m"]["120"]["rmse"], out["models"]["gfs"]["tmp2m"]["120"]["rmse"])
        self.assertGreater(out["models"]["gfs"]["tmp2m"]["24"]["acc"], out["models"]["gfs"]["tmp2m"]["120"]["acc"])  # score decays with lead

    def test_long_lead_has_fewer_samples_and_young_archive_is_withheld(self):
        out = ms.compute_scores(archive_for(8), today=date(2026, 11, 20))
        self.assertIsNone(out["models"]["gfs"]["tmp2m"]["240"]["acc"])  # no verifying runs yet
        self.assertIsNotNone(out["models"]["gfs"]["tmp2m"]["24"]["acc"])  # 7 pairs >= 5

    def test_archive_merge_dedupes_and_prunes(self):
        old = ms.extract_run("gfs", payload("2025010100", 1))
        new = ms.extract_run("gfs", payload("2026112700", 1))
        merged = ms.merge_archive({"runs": [old, new]}, [new, None], today=date(2026, 11, 28))
        self.assertEqual([r["run"] for r in merged["runs"]], ["2026112700"])

if __name__ == "__main__":
    unittest.main()
