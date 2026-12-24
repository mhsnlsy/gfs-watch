// "Yağış saatleri" must read only the ECMWF package and agree with the rain sentence of the station card.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../site/home-app.js", import.meta.url), "utf8");
const body = app.slice(app.indexOf("function renderRainDays"), app.indexOf("// Never let an empty/null station state"));
assert.ok(body.includes("ecmwfBriefingPoints()"), "rain hours come from ECMWF");
assert.ok(!body.includes("briefingForecastPoints") && !body.includes("__METEOPT_F180_DOCUMENT"), "no GFS fallback");

const clock = app.slice(app.indexOf("const meteoptCanonicalDateLabel"), app.indexOf("const symbolFor"));
const parse = app.slice(app.indexOf("function ecmwfRainPoints"), app.indexOf("function renderRainWindow"));
const start = app.indexOf("function tableForecastDayKey");
const end = app.indexOf('window.addEventListener("meteopt-gfs-f72-updated"', start);
const sandbox = { window: {}, $: () => null, setTimeout: () => 0 };
vm.createContext(sandbox);
vm.runInContext(clock + "\nlet ecmwfForecast=null;\n" + parse + app.slice(start, end) +
  "\nthis.lines=(doc,now)=>{ecmwfForecast=doc;return rainDayLines(ecmwfBriefingPoints(),now,BRIEFING_ECMWF_WINDOW_HOURS);};", sandbox);

// ECMWF 00Z run of 24 Dec 2026 (Thursday), read at 16:32 TSİ.
const run = Date.parse("2026-12-24T00:00:00Z");
const wet = { 30: 0.3, 33: 0.4, 36: 0.9, 39: 0.2, 126: 5 };
const forecasts = [];
for (let h = 3; h <= 144; h += 3) forecasts.push({
  forecast_hour: h, valid_time_utc: new Date(run + h * 3600000).toISOString(), temperature_2m_c: 9,
  precipitation_interval_mm: wet[h] || 0, precipitation_interval_hours: 3
});
const lines = [...sandbox.lines({ forecasts }, Date.parse("2026-12-24T13:32:00Z"))];
assert.equal(lines.length, 5);
assert.equal(lines[0], "Perşembe · yağış yok");
assert.equal(lines[1], "Cuma · 06:00–18:00 · 1,8 mm");
// An older run (24 h) still fills the fifth day.
const later = [...sandbox.lines({ forecasts }, Date.parse("2026-12-25T06:00:00Z"))];
assert.equal(later.length, 5);
assert.ok(later[4].startsWith("Salı") && later[4].includes("06:00–09:00") && later[4].includes("5,0 mm"));
console.log("Rain hours ECMWF source passed.", lines.join(" | "));
