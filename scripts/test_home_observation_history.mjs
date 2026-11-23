import fs from "node:fs";
import assert from "node:assert/strict";

const html = fs.readFileSync("site/index.html", "utf8");
const koyHtml = fs.readFileSync("site/koy.html", "utf8");
const js = fs.readFileSync("site/home-observation-history.js", "utf8");
const koyJs = fs.readFileSync("site/koy-observation-history.js", "utf8");
const climate = fs.readFileSync("site/koy-climate.js", "utf8");

// Mount contract
assert.match(html, /id="home-observation-history-mount"/);
assert.match(html, /<script src="\.\/home-observation-history\.js\?v=[^"]+" defer><\/script>/);
assert.ok(html.indexOf('id="istanbul-climate"') < html.indexOf('id="home-observation-history-section"'));
assert.ok(html.indexOf('id="home-observation-history-section"') < html.indexOf('id="enka-kamera"'));
assert.ok(!html.includes("LONG TERM FOR NOV 19"), "stale hard-coded climatology placeholder must be gone");

// Regressions: dead tooltip helpers, copy-pasted Köy log label, index-based x axis
assert.ok(!js.includes("showTooltipAtX") && !js.includes('$("oh-tooltip")'), "dead tooltip helpers");
assert.ok(!js.includes('"Köy Observation History:"'), "log label must name the homepage card");
assert.match(js, /domain\.t0/, "x axis must be time based");
assert.match(js, /data-retry/, "failed history load needs a retry button");

// The Köy page's observation history card is a near-duplicate file and shared every one
// of the above bugs; it must carry the same fixes, under its own ids/labels.
assert.ok(!koyJs.includes("showTooltipAtX") && !koyJs.includes('$("oh-tooltip")'), "Köy: dead tooltip helpers");
assert.match(koyJs, /domain\.t0/, "Köy: x axis must be time based");
assert.match(koyJs, /data-retry/, "Köy: failed history load needs a retry button");
assert.match(koyJs, /function bucketMinutes/, "Köy: bucket size must come from the shared helper");
assert.ok(!/const bucket=key<=48\?10:key<=168\?30:60;/.test(koyJs), "Köy: load() must reuse bucketMinutes, not a second copy");

// Climatology regressions
assert.match(climate, /monthNameFromPeriod/);
assert.match(climate, /classList\.toggle\("stale"/);
assert.ok(!/let document;/.test(climate), "getJSON must not shadow the global document");

// Behavioural test of the daily precipitation transform
const match = js.match(/function localDailyPrecipitation\(points\)\{[\s\S]*?\n\}/);
assert.ok(match, "localDailyPrecipitation must exist");
const localDailyPrecipitation = new Function(match[0] + "; return localDailyPrecipitation;")();
// Istanbul is UTC+3 → local midnight = 21:00 UTC of the previous day
const at = (utc, value) => ({ time: utc + "Z", value });
const values = points => localDailyPrecipitation(points).map(p => p.value);

// 1. Window starting mid-day keeps the cumulative value instead of re-basing to zero
assert.deepEqual(values([
  at("2026-11-22T07:00:00", 3.2), at("2026-11-22T09:00:00", 3.6), at("2026-11-22T12:00:00", 4.0)
]), [3.2, 3.6, 4.0]);

// 2. Rain in the first bucket after local midnight is not swallowed
assert.deepEqual(values([
  at("2026-11-22T20:50:00", 4.0), at("2026-11-22T21:00:00", 0.4), at("2026-11-22T21:10:00", 0.6)
]), [4.0, 0.4, 0.6]);

// 3. MGM counter resetting late: yesterday's total carried into the new day is not shown as rain
assert.deepEqual(values([
  at("2026-11-22T20:50:00", 4.0), at("2026-11-22T21:00:00", 4.0), at("2026-11-22T21:10:00", 0.0),
  at("2026-11-22T21:20:00", 0.2)
]), [4.0, 0, 0, 0.2]);

// 4. Carry-over plus real rain before the reset only counts the increase
assert.deepEqual(values([
  at("2026-11-22T20:50:00", 4.0), at("2026-11-22T21:00:00", 4.0), at("2026-11-22T21:10:00", 4.5)
]).map(v => Math.round(v * 10) / 10), [4.0, 0, 0.5]);

// 5. A dry day after a dry day stays zero
assert.deepEqual(values([
  at("2026-11-22T10:00:00", 0), at("2026-11-23T10:00:00", 0)
]), [0, 0]);

// Same behavioural test, run against the Köy copy of localDailyPrecipitation.
const koyMatch = koyJs.match(/function localDailyPrecipitation\(points\)\{[\s\S]*?\n\}/);
assert.ok(koyMatch, "Köy: localDailyPrecipitation must exist");
const koyLocalDailyPrecipitation = new Function(koyMatch[0] + "; return localDailyPrecipitation;")();
assert.deepEqual(
  koyLocalDailyPrecipitation([at("2026-11-22T20:50:00", 4.0), at("2026-11-22T21:00:00", 4.0), at("2026-11-22T21:10:00", 0.0), at("2026-11-22T21:20:00", 0.2)]).map(p => p.value),
  [4.0, 0, 0, 0.2]
);

console.log("Home observation history and climatology regression tests passed.");
