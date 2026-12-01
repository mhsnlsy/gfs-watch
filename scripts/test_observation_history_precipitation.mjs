import fs from "node:fs";
import assert from "node:assert/strict";

for (const file of ["site/koy-observation-history.js", "site/home-observation-history.js"]) {
  const source = fs.readFileSync(file, "utf8");
  const match = source.match(/function localDailyPrecipitation\(points\)\{[\s\S]*?\n\}\n/);
  assert.ok(match, file + ": localDailyPrecipitation not found");
  const fn = new Function(match[0] + "; return localDailyPrecipitation;")();
  const at = (utc, value) => ({ time: utc, value });
  let out = fn([at("2026-11-26T09:00:00Z", 2.4), at("2026-11-26T10:00:00Z", 2.6)]);
  assert.deepEqual(out.map(p => p.value), [2.4, 2.6], file + ": mid-day window lost accumulated rain");
  out = fn([
    at("2026-11-30T20:55:00Z", 13.0),
    at("2026-11-30T21:05:00Z", 13.2),
    at("2026-11-30T23:55:00Z", 13.8),
    at("2026-12-01T00:05:00Z", 0.0),
    at("2026-12-01T00:10:00Z", 0.4),
    at("2026-12-01T21:05:00Z", 0.7),
    at("2026-12-01T21:10:00Z", 0.8)
  ]);
  assert.deepEqual(out.map(p => Number(p.value.toFixed(2))), [13.0, 0.2, 0.8, 0.8, 1.2, 0.3, 0.4],
    file + ": TSİ midnight split or source rollover misattributed");
  assert.ok(source.includes("data-retry") && source.includes("oh-retry"), file + ": retry button missing");
  assert.ok(source.includes("gapMs:bucketMinutes(state.hours)"), file + ": shared chart time domain missing");
}
console.log("Observation history: TSİ midnight rainfall and source rollover tests passed.");
