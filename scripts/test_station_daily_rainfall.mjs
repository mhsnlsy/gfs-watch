import fs from "node:fs";
import assert from "node:assert/strict";
const source = fs.readFileSync("station-worker/src/index.js", "utf8");
const match = source.match(/function buildLocalDailyRainTotals\(samples, monthStartDate\)\s*\{[\s\S]*?\n\}\n/);
assert.ok(match, "buildLocalDailyRainTotals helper not found");
const build = new Function(match[0] + "; return buildLocalDailyRainTotals;")();
const samples = [];
const add = (utc, raw) => samples.push({observed_at_utc:utc,fetched_at_utc:utc,rain_00_now_mm:raw});
add("2026-11-30T20:55:00.000Z",13.0);
add("2026-11-30T21:05:00.000Z",13.2);
for(let t=Date.parse("2026-11-30T21:15:00.000Z");t<Date.parse("2026-11-30T23:55:00.000Z");t+=10*60000)add(new Date(t).toISOString(),13.2);
add("2026-11-30T23:55:00.000Z",13.8);
add("2026-12-01T00:05:00.000Z",0.0);
add("2026-12-01T00:15:00.000Z",0.4);
for(let t=Date.parse("2026-12-01T00:25:00.000Z");t<Date.parse("2026-12-01T21:05:00.000Z");t+=10*60000)add(new Date(t).toISOString(),0.4);
add("2026-12-01T21:05:00.000Z",0.7);
add("2026-12-01T21:15:00.000Z",0.8);
const totals=build(samples,"2026-12-01");
assert.ok(totals.get("2026-12-01")?.complete);
assert.ok(totals.get("2026-12-02")?.complete);
assert.equal(Number(totals.get("2026-12-01").total_mm.toFixed(1)),1.2);
assert.equal(Number(totals.get("2026-12-02").total_mm.toFixed(1)),0.4);
const gap=build([
 {observed_at_utc:"2026-11-30T20:55:00Z",fetched_at_utc:"2026-11-30T20:55:00Z",rain_00_now_mm:13},
 {observed_at_utc:"2026-11-30T21:20:00Z",fetched_at_utc:"2026-11-30T21:20:00Z",rain_00_now_mm:13.5}
],"2026-12-01");
assert.equal(gap.get("2026-12-01")?.complete,false);
const noBaseline=build([{observed_at_utc:"2026-12-01T00:05:00Z",fetched_at_utc:"2026-12-01T00:05:00Z",rain_00_now_mm:13.5}],"2026-12-01");
assert.equal(noBaseline.get("2026-12-01")?.complete,false);
console.log("Station climate: TSİ 00:00 daily rain and no carry-over tests passed.");
