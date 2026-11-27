import fs from "node:fs";
import assert from "node:assert/strict";

// localDailyPrecipitation: rain_00_now_mm is MGM's rain accumulated since local midnight.
// The chart shows it as is; only a late-reset carry-over from the previous day is removed.
for (const file of ["site/koy-observation-history.js", "site/home-observation-history.js"]) {
  const source = fs.readFileSync(file, "utf8");
  const match = source.match(/function localDailyPrecipitation\(points\)\{[\s\S]*?\n\}\n/);
  assert.ok(match, file + ": localDailyPrecipitation not found");
  const fn = new Function(match[0] + "; return localDailyPrecipitation;")();
  const at = (utc, value) => ({ time: utc, value });

  // Window starts mid-day: the day's accumulated rain must not be cut to zero.
  let out = fn([at("2026-11-26T09:00:00Z", 2.4), at("2026-11-26T10:00:00Z", 2.6)]);
  assert.deepEqual(out.map(p => p.value), [2.4, 2.6], file + ": mid-day window lost the day's rain");

  // Rain right after local midnight (21:10Z = 00:10 TSİ) is kept.
  out = fn([at("2026-11-26T20:50:00Z", 0), at("2026-11-26T21:10:00Z", 0.8)]);
  assert.equal(out[1].value, 0.8, file + ": rain just after midnight dropped");

  // Counter not yet reset right after midnight: previous day's total is carried, removed until it drops.
  out = fn([at("2026-11-26T20:50:00Z", 5), at("2026-11-26T21:10:00Z", 5), at("2026-11-26T21:30:00Z", 0), at("2026-11-26T22:00:00Z", 0.4)]);
  assert.deepEqual(out.map(p => p.value), [5, 0, 0, 0.4], file + ": late counter reset mishandled");

  // The history UI offers a retry button and keeps the shared chart time domain.
  assert.ok(source.includes("data-retry") && source.includes("oh-retry"), file + ": retry button missing");
  assert.ok(source.includes("gapMs:bucketMinutes(state.hours)"), file + ": shared time domain missing");
}
console.log("Observation history precipitation and retry contracts passed.");
