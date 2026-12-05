import fs from "node:fs";
import assert from "node:assert/strict";

const source = fs.readFileSync("station-worker/src/index.js", "utf8");
const match = source.match(/function buildLocalDailyRainAccounting\(samples, firstDate = "0000-01-01"\)\s*\{[\s\S]*?\n\}\n/);
assert.ok(match, "buildLocalDailyRainAccounting helper not found");
const build = new Function(match[0] + "; return buildLocalDailyRainAccounting;")();

const samples = [];
const add = (utc, raw, rain1h = 1, rain24h = 20) => samples.push({
  observed_at_utc: utc, fetched_at_utc: utc,
  rain_00_now_mm: raw, rain_1h_mm: rain1h, rain_24h_mm: rain24h
});
add("2026-11-30T20:55:00.000Z", 13.0);
add("2026-11-30T21:05:00.000Z", 13.2);
for (let t = Date.parse("2026-11-30T21:15:00.000Z"); t < Date.parse("2026-11-30T23:55:00.000Z"); t += 10 * 60000) {
  add(new Date(t).toISOString(), 13.2);
}
add("2026-11-30T23:55:00.000Z", 13.8);
add("2026-12-01T00:05:00.000Z", 0.0, 0.5);
add("2026-12-01T00:15:00.000Z", 0.4, 0.5);
for (let t = Date.parse("2026-12-01T00:25:00.000Z"); t < Date.parse("2026-12-01T21:05:00.000Z"); t += 10 * 60000) {
  add(new Date(t).toISOString(), 0.4);
}
add("2026-12-01T21:05:00.000Z", 0.7, 0.5);
add("2026-12-01T21:15:00.000Z", 0.8, 0.5);

const valid = build(samples, "2026-12-01");
assert.ok(valid.totals.get("2026-12-01")?.complete);
assert.ok(valid.totals.get("2026-12-02")?.complete);
assert.equal(valid.totals.get("2026-12-01").total_mm, 1.2);
assert.equal(valid.totals.get("2026-12-02").total_mm, 0.4);
assert.equal(valid.series.at(-1).daily_total_mm, 0.4);

// A 25-minute gap within one TSİ day is recoverable only when MGM's
// rolling one-hour measurement corroborates the counter increment.
const verifiedGap = build([
  {observed_at_utc:"2026-11-30T20:55:00Z",fetched_at_utc:"2026-11-30T20:55:00Z",rain_00_now_mm:13,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:05:00Z",fetched_at_utc:"2026-11-30T21:05:00Z",rain_00_now_mm:13.1,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:30:00Z",fetched_at_utc:"2026-11-30T21:30:00Z",rain_00_now_mm:13.6,rain_1h_mm:1,rain_24h_mm:20}
], "2026-12-01");
assert.equal(verifiedGap.totals.get("2026-12-01")?.complete, true);
assert.equal(verifiedGap.totals.get("2026-12-01")?.total_mm, 0.6);

// An extended gap without the one-hour cross-check remains invalid.
const gapWithoutCrossCheck = build([
  {observed_at_utc:"2026-11-30T20:55:00Z",fetched_at_utc:"2026-11-30T20:55:00Z",rain_00_now_mm:13,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:05:00Z",fetched_at_utc:"2026-11-30T21:05:00Z",rain_00_now_mm:13.1,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:30:00Z",fetched_at_utc:"2026-11-30T21:30:00Z",rain_00_now_mm:13.6,rain_1h_mm:null,rain_24h_mm:20}
], "2026-12-01");
assert.equal(gapWithoutCrossCheck.totals.get("2026-12-01")?.complete, false);
assert.equal(gapWithoutCrossCheck.totals.get("2026-12-01")?.invalid_reason,
  "long-interval-missing-mgm-1h-cross-check");

const negativeCrossCheck = build([
  {observed_at_utc:"2026-11-30T20:55:00Z",fetched_at_utc:"2026-11-30T20:55:00Z",rain_00_now_mm:13,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:05:00Z",fetched_at_utc:"2026-11-30T21:05:00Z",rain_00_now_mm:13.1,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:30:00Z",fetched_at_utc:"2026-11-30T21:30:00Z",rain_00_now_mm:13.6,rain_1h_mm:-1,rain_24h_mm:20}
], "2026-12-01");
assert.equal(negativeCrossCheck.totals.get("2026-12-01")?.complete, false);
assert.equal(negativeCrossCheck.totals.get("2026-12-01")?.invalid_reason,
  "long-interval-missing-mgm-1h-cross-check");

// A long gap crossing local midnight cannot be assigned to one TSİ day safely.
const midnightGap = build([
  {observed_at_utc:"2026-11-30T20:50:00Z",fetched_at_utc:"2026-11-30T20:50:00Z",rain_00_now_mm:13,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:15:00Z",fetched_at_utc:"2026-11-30T21:15:00Z",rain_00_now_mm:13.2,rain_1h_mm:1,rain_24h_mm:20}
], "2026-12-01");
assert.equal(midnightGap.totals.get("2026-12-02")?.complete, false);
assert.equal(midnightGap.totals.get("2026-12-02")?.invalid_reason,
  "long-interval-crosses-local-midnight");

// A gap longer than one hour is outside the independent cross-check window.
const longGap = build([
  {observed_at_utc:"2026-11-30T20:55:00Z",fetched_at_utc:"2026-11-30T20:55:00Z",rain_00_now_mm:13,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T21:05:00Z",fetched_at_utc:"2026-11-30T21:05:00Z",rain_00_now_mm:13.1,rain_1h_mm:1,rain_24h_mm:20},
  {observed_at_utc:"2026-11-30T22:10:00Z",fetched_at_utc:"2026-11-30T22:10:00Z",rain_00_now_mm:13.6,rain_1h_mm:1,rain_24h_mm:20}
], "2026-12-01");
assert.equal(longGap.totals.get("2026-12-01")?.complete, false);
assert.equal(longGap.totals.get("2026-12-01")?.invalid_reason, "poll-gap-over-60-minutes");

const noBaseline = build([
  {observed_at_utc:"2026-12-01T21:05:00Z",fetched_at_utc:"2026-12-01T21:05:00Z",rain_00_now_mm:13.5,rain_1h_mm:1,rain_24h_mm:20}
], "2026-12-02");
assert.equal(noBaseline.totals.get("2026-12-02")?.complete, false);

const spike = build([
  {observed_at_utc:"2026-12-01T20:59:00Z",fetched_at_utc:"2026-12-01T20:59:00Z",rain_00_now_mm:0,rain_1h_mm:0.2,rain_24h_mm:20},
  {observed_at_utc:"2026-12-01T21:01:00Z",fetched_at_utc:"2026-12-01T21:01:00Z",rain_00_now_mm:33.2,rain_1h_mm:0.2,rain_24h_mm:20}
], "2026-12-02");
assert.equal(spike.totals.get("2026-12-02")?.complete, false);
assert.equal(spike.totals.get("2026-12-02")?.invalid_reason, "counter-increment-exceeds-mgm-1h-rainfall");

const unexpectedReset = build([
  {observed_at_utc:"2026-12-01T20:59:00Z",fetched_at_utc:"2026-12-01T20:59:00Z",rain_00_now_mm:3,rain_1h_mm:3,rain_24h_mm:10},
  {observed_at_utc:"2026-12-01T21:02:00Z",fetched_at_utc:"2026-12-01T21:02:00Z",rain_00_now_mm:0,rain_1h_mm:0,rain_24h_mm:10}
], "2026-12-02");
assert.equal(unexpectedReset.totals.get("2026-12-02")?.complete, false);
assert.equal(unexpectedReset.totals.get("2026-12-02")?.invalid_reason, "unexpected-counter-reset");

const exceeds24h = build([
  {observed_at_utc:"2026-12-01T20:59:00Z",fetched_at_utc:"2026-12-01T20:59:00Z",rain_00_now_mm:0,rain_1h_mm:5,rain_24h_mm:20},
  {observed_at_utc:"2026-12-01T21:02:00Z",fetched_at_utc:"2026-12-01T21:02:00Z",rain_00_now_mm:2,rain_1h_mm:5,rain_24h_mm:1}
], "2026-12-02");
assert.equal(exceeds24h.totals.get("2026-12-02")?.complete, false);
assert.equal(exceeds24h.totals.get("2026-12-02")?.invalid_reason, "local-day-total-exceeds-mgm-24h-rainfall");

console.log("Eyüpsultan local-day rainfall: counter, 1-hour/24-hour cross-check, reset and gap tests passed.");
