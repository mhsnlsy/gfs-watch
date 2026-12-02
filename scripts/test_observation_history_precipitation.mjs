import fs from "node:fs";
import assert from "node:assert/strict";

const at = (utc, value) => ({ time: utc, value });

// Köy keeps its own source-counter archive and local TSİ reconstruction.
{
  const file = "site/koy-observation-history.js";
  const source = fs.readFileSync(file, "utf8");
  const match = source.match(/function localDailyPrecipitation\(points\)\{[\s\S]*?\n\}\n/);
  assert.ok(match, file + ": localDailyPrecipitation not found");
  const fn = new Function(match[0] + "; return localDailyPrecipitation;")();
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

// Istanbul home uses the station-worker's verified daily rainfall, not a second
// browser-side sum of the raw MGM counter. This keeps the home chart and climate
// card on one Eyüpsultan 18101 calculation and one quality-control decision.
{
  const file = "site/home-observation-history.js";
  const source = fs.readFileSync(file, "utf8");
  assert.ok(source.includes('field:"rain_day_mm"'), file + ": server-verified daily field missing");
  assert.ok(source.includes("/history-graph/eyupsultan"), file + ": Eyüpsultan history API missing");
  assert.ok(!/function localDailyPrecipitation\(points\)/.test(source),
    file + ": duplicate browser-side daily-rain calculation must stay removed");
  assert.ok(source.includes("data-retry") && source.includes("oh-retry"), file + ": retry button missing");
  assert.ok(source.includes("gapMs:bucketMinutes(state.hours)"), file + ": shared chart time domain missing");
}
console.log("Observation history: Köy TSİ rainfall and Eyüpsultan server-verified daily-rain contracts passed.");
