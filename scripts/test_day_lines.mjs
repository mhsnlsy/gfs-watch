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

// Wind: every day with steps above 8.5 km/h names its dominant wind by direction.
const wstep = (local, speed, dir) => ({ valid_time_istanbul: local + ":00+03:00", wind_speed_10m_kmh: speed, wind_direction_10m_deg: dir });
const windPoints = [
  wstep("2026-12-09T09:00", 8.5, 200),                       // exactly 8.5 does not count
  wstep("2026-12-10T09:00", 12, 200), wstep("2026-12-10T12:00", 25, 220), wstep("2026-12-10T15:00", 9, 45), // lodos wins (2 steps)
  wstep("2026-12-11T09:00", 20, 190),                         // lodos continues
  wstep("2026-12-12T09:00", 9, 45), wstep("2026-12-12T12:00", 14, 60),   // poyraz
  wstep("2026-12-13T09:00", 15, 300),                         // karayel
  wstep("2026-12-14T09:00", 9, 100),                          // E: unnamed sector -> compass name
];
const windy = api.buildLines({ now, daily, points: windPoints, cloud, classify, observed: [] });
assert.equal(windy[0].windText, null, "8.5 km/h or less is not written");
assert.equal(windy[1].windText, "Lodos geliyor · 25 km/sa");
assert.equal(windy[2].windText, "Lodos sürüyor · 20 km/sa");
assert.equal(windy[3].windText, "Poyraz geliyor · 14 km/sa");
assert.equal(windy[4].windText, "Karayel geliyor · 15 km/sa");
assert.ok(api.lineText(windy[1]).endsWith(" · Lodos geliyor · 25 km/sa"));
const todayWind = api.buildLines({ now, daily, points: [wstep("2026-12-09T12:00", 30, 200)], cloud, classify, observed: [] });
assert.equal(todayWind[0].windText, "Lodos esiyor · 30 km/sa");
const eastDay = api.buildLines({ now: Date.parse("2026-12-14T09:00:00Z"), daily, points: windPoints, cloud, classify, observed: [] });
assert.equal(eastDay[0].windText, "Doğu rüzgârı esiyor · 9 km/sa");
// Sector boundaries match shared/tomorrow-local-wind.js; compass names match home-app.js windDirectionTr.
const { windSector } = await import("../shared/tomorrow-local-wind.js");
for (let deg = 0; deg < 360; deg += 0.25) {
  const group = api.windGroup(deg);
  const named = windSector(deg);
  assert.equal(["lodos", "karayel", "poyraz"].includes(group.id) ? group.id : "other", named, "sector at " + deg);
}
const home0 = fs.readFileSync("site/home-app.js", "utf8");
const table = home0.slice(home0.indexOf("const windDirectionTr={"), home0.indexOf("};", home0.indexOf("const windDirectionTr={")));
for (const [code, name] of Object.entries(sandbox.window.GFSDayLines.COMPASS_TR)) {
  assert.ok(table.includes(code + ':"' + name + '"'), "compass name " + code);
}
assert.equal(api.WIND_MIN_KMH, 8.5);

// Wiring: home page uses the lines, the 4-box summary is gone.
const home = fs.readFileSync("site/home-app.js", "utf8"), index = fs.readFileSync("site/index.html", "utf8");
assert.ok(home.includes("window.GFSDayLines") && !home.includes("GFSDaySummary"));
assert.ok(index.includes("day-lines.js") && !index.includes("day-summary"));
console.log("Five-day temperature lines (min/max + rainy/sunny/snowy/overcast/partly cloudy) passed.");
