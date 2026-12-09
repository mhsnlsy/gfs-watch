import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const sandbox = { window: {}, console };
vm.runInNewContext(fs.readFileSync("site/day-lines.js", "utf8"), sandbox);
const api = sandbox.window.GFSDayLines;
assert.ok(api && typeof api.buildLines === "function");

// 2026-12-09 is a Wednesday. "now" = 12:00 Istanbul.
const now = Date.parse("2026-12-09T09:00:00Z");
const daily = [
  ["2026-12-09", 3, 8], ["2026-12-10", 3, 10], ["2026-12-11", 1, 6], ["2026-12-12", 5, 11], ["2026-12-13", -2, 3], ["2026-12-14", 0, 4],
].map(([date_istanbul, lo, hi]) => ({ date_istanbul, temperature_min_c: lo, temperature_max_c: hi }));
const step = (local, mm, temp = 6, rh = 80) => ({ valid_time_istanbul: local + ":00+03:00", precipitation_interval_mm: mm, temperature_2m_c: temp, humidity_2m_percent: rh });
const classify = (mm, t) => (t <= 0.5 ? "snow" : t <= 2.5 ? "mixed" : "rain");
const points = [
  step("2026-12-10T12:00", 0.3),                       // light drizzle: still reads as the sky
  step("2026-12-12T09:00", 2.5), step("2026-12-12T12:00", 3.0),   // rainy day, 5.5 mm
  step("2026-12-13T09:00", 0.6, -1, 95),               // snow, 0.5 mm is enough
  step("2026-12-14T09:00", 0.8, 1.5), step("2026-12-14T12:00", 0.9, 1.5), // sleet
];
const cloud = { "2026-12-09": 10, "2026-12-10": 50, "2026-12-11": 90, "2026-12-12": 95, "2026-12-13": 90, "2026-12-14": 20 };

const lines = api.buildLines({ now, daily, points, cloud, classify, observed: [] });
assert.equal(lines.length, 5, "exactly five days");
assert.equal(JSON.stringify(lines.map(l => l.label)), JSON.stringify(["Bugün (Çarşamba)", "Yarın (Perşembe)", "Cuma", "Cumartesi", "Pazar"]));
assert.equal(JSON.stringify(lines.map(l => l.text)), JSON.stringify(["Güneşli", "Parçalı bulutlu", "Kapalı", "Yağmurlu", "Karlı"]));
assert.equal(api.lineText(lines[1]), "Yarın (Perşembe) · 3° / 10° · Parçalı bulutlu", "light drizzle does not make a rainy day");
assert.equal(api.lineText(lines[3]), "Cumartesi · 5° / 11° · Yağmurlu · 5,5 mm");
assert.equal(api.lineText(lines[4]), "Pazar · −2° / 3° · Karlı · 0,6 mm".replace("−", "-"));

// Sleet and missing cloud data.
const sleet = api.buildLines({ now: Date.parse("2026-12-13T09:00:00Z"), daily, points, cloud: null, classify, observed: [] });
assert.equal(sleet[1].text, "Karla karışık yağmurlu");
const dry = api.buildLines({ now, daily, points: [], cloud: null, classify, observed: [] });
assert.equal(dry[0].text, null, "without cloud data a dry day carries no invented sky word");
assert.equal(api.lineText(dry[0]), "Bugün (Çarşamba) · 3° / 8°");

// Today's range includes the station's observed extremes.
const observed = [
  { observed_at_utc: "2026-12-09T01:00:00Z", temperature_2m_c: 1.2 },   // 04:00 Istanbul today
  { observed_at_utc: "2026-12-08T20:00:00Z", temperature_2m_c: -9 },    // yesterday: ignored
  { observed_at_utc: "2026-12-09T08:00:00Z", temperature_2m_c: 9.4 },
];
const withObs = api.buildLines({ now, daily, points: [], cloud, classify, observed });
assert.equal(withObs[0].lo, 1.2);
assert.equal(withObs[0].hi, 9.4);

// Wiring: home page uses the lines, the 4-box summary is gone.
const home = fs.readFileSync("site/home-app.js", "utf8"), index = fs.readFileSync("site/index.html", "utf8");
assert.ok(home.includes("window.GFSDayLines") && !home.includes("GFSDaySummary"));
assert.ok(index.includes("day-lines.js") && !index.includes("day-summary"));
console.log("Five-day temperature lines (min/max + rainy/sunny/snowy/overcast/partly cloudy) passed.");
