// Homepage station card and ECMWF heavy-rain warning must name the precipitation type
// (snow / sleet / rain) with the shared wet-bulb rule, and the station rain chart must use
// the same hourly axis as the temperature chart.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../site/home-app.js", import.meta.url), "utf8");
const rulesSrc = fs.readFileSync(new URL("../site/precipitation-type.js", import.meta.url), "utf8");
const heavySrc = fs.readFileSync(new URL("../site/heavy-rain.js", import.meta.url), "utf8");
const slice = (from, to) => {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `missing source section ${from}`);
  return app.slice(a, b);
};
const fmtDef = app.match(/const fmt=\(value,digits=1\)=>[^\n]+/)[0];
const symbolDef = app.match(/const symbolFor=[^\n]+/)[0];
const clock = slice("const meteoptCanonicalDateLabel", "const symbolFor");

function context() {
  const sandbox = { window: {}, Intl, Number, Math, Array, Promise, document: {} };
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(rulesSrc, sandbox);
  vm.runInContext(heavySrc, sandbox);
  return sandbox;
}

// --- 1. Station card helpers -------------------------------------------------------------
{
  const sandbox = context();
  vm.runInContext(
    "const numeric=v=>typeof v==='number'&&Number.isFinite(v);\n" + symbolDef + "\n" +
    slice("function calculateWetBulb", "/* feels-like:start */") + "\n" +
    slice("function precipitationKind", "function renderStationCard") +
    "\nthis.__api={calculateWetBulb,precipitationKind,precipitationWord,stationWeatherSymbol,stationWeatherSymbolView};",
    sandbox
  );
  const api = sandbox.__api;
  // Screenshot case: Eyüpsultan 0.7 °C, 92 % humidity, 0.1 mm in the last hour.
  const wet = api.calculateWetBulb(0.7, 92);
  assert.ok(Math.abs(wet - -0.1) < 0.06, "wet-bulb of the screenshot case is about -0.1 °C");
  const snow = api.precipitationKind(0.1, 0.7, wet);
  assert.equal(snow, "snow");
  assert.equal(api.precipitationWord(snow), "Kar yağışı");
  assert.equal(api.stationWeatherSymbol(0.1, snow), "🌨️");
  assert.equal(api.precipitationKind(0.1, 2, 1.5), "mixed");
  assert.equal(api.precipitationWord("mixed"), "Sulu kar");
  assert.equal(api.stationWeatherSymbol(0.1, "mixed"), "🌧️");
  const rain = api.precipitationKind(0.3, 8, 6);
  assert.equal(rain, "rain");
  assert.equal(api.precipitationWord(rain), "Yağışlı");
  assert.equal(api.stationWeatherSymbol(0.3, rain), "🌦️", "light rain no longer shows a dry partly-cloudy icon");
  assert.equal(api.stationWeatherSymbol(0, "none"), "⛅", "dry weather keeps the old daytime symbol");

  sandbox.window.IstanbulSky = {
    istanbulSky: date => ({ night: date.getTime() >= Date.parse("2026-12-14T15:00:00Z"), moon: { name: "Hilal" } }),
    moonPhaseSvg: () => '<svg class="moon-phase-svg"><circle /></svg>'
  };
  const night = api.stationWeatherSymbolView(0, "none", new Date("2026-12-14T18:00:00Z"));
  assert.equal(night.night, true);
  assert.equal(night.symbol, "☁️", "night clear/partly cloudy symbol must not include a sun");
  assert.equal(night.moonName, "Hilal");
  assert.match(night.moonSvg, /moon-phase-svg/, "night icon includes the calculated moon phase");
  assert.doesNotMatch(night.symbol, /☀️|🌞|⛅/, "no sun-bearing glyph is permitted at night");

  const nightRain = api.stationWeatherSymbolView(0.3, "rain", new Date("2026-12-14T18:00:00Z"));
  assert.equal(nightRain.symbol, "🌧️", "night light rain must not use a sun-bearing shower symbol");
  const day = api.stationWeatherSymbolView(0, "none", new Date("2026-12-14T09:00:00Z"));
  assert.equal(day.night, false);
  assert.equal(day.symbol, "⛅", "daytime icon remains unchanged");
  // Missing wet-bulb must keep the neutral wording.
  assert.equal(api.precipitationWord(api.precipitationKind(0.1, 0.7, null)), "Yağışlı");
}
assert.match(app, /precipitationWord\(precipKind\)\+" · "\+fmt\(rain1h,1\)\+" mm \/ son 1 saat"/, "station badge uses the precipitation type word");
assert.match(app, /renderStationWeatherSymbol\(\$\("weather-symbol"\),rain1h,precipKind,new Date\(\)\)/, "station icon follows precipitation type and local daylight");
assert.match(app, /function updateStationSky\(now\)/, "day/night icon updates with the local sky clock");
assert.match(app, /renderStationWeatherSymbol\(weatherIcon,rain,weatherIcon\.dataset\.stationPrecipKind\|\|"unknown",date\)/, "day/night icon refresh uses current sun position");

// --- 2. Heavy ECMWF warning: MGM 12-hour classes (rain 21 mm, snow/sleet 5 mm) and the type word ---
{
  const run0 = Date.parse("2026-12-06T12:00:00Z");
  // `mmByHour` maps a forecast hour to the 3-hour precipitation of that step.
  const run = (temp, humidity, mmByHour) => {
    const nodes = {};
    const el = id => nodes[id] || (nodes[id] = { textContent: "", innerHTML: "", hidden: true, dataset: {} });
    const RealDate = Date, fixed = RealDate.parse("2026-12-07T05:00:00Z");
    class FakeDate extends RealDate {
      constructor(...a) { a.length ? super(...a) : super(fixed); }
      static now() { return fixed; }
    }
    const sandbox = context();
    Object.assign(sandbox, { $: el, Date: FakeDate });
    vm.runInContext(
      "const numeric=v=>typeof v==='number'&&Number.isFinite(v);\n" + fmtDef + "\n" + clock + "\n" +
      slice("function calculateWetBulb", "/* feels-like:start */") + "\n" +
      slice("function precipitationKind", "function renderStationCard") + "\n" +
      slice("let latestRainForecastPoints=[]", "function attachStationHistoryTooltip") +
      "\nthis.__api={ecmwfRainPoints,renderRainWindow,setLoaded(){ecmwfRainLoaded=true}};",
      sandbox
    );
    const points = [];
    for (let h = 3; h <= 120; h += 3) {
      points.push({
        forecast_hour: h, valid_time_utc: new Date(run0 + h * 3600000).toISOString(),
        temperature_2m_c: temp, humidity_2m_percent: humidity,
        precipitation_interval_mm: mmByHour[h] || 0, precipitation_interval_hours: 3
      });
    }
    sandbox.__api.setLoaded();
    sandbox.__api.renderRainWindow(sandbox.__api.ecmwfRainPoints({ forecasts: points }));
    const node = el("rain-brief-heavy");
    return node.hidden ? "" : node.textContent;
  };
  // The 12-hour MGM class (rain 21 mm) is split into 3-hour slices: 5.25 mm per 3 h.
  assert.equal(run(9, 80, { 36: 2.3 }), "", "2.3 mm rain in 3 h is not heavy");
  assert.equal(run(9, 80, { 36: 5.2 }), "", "5.2 mm in 3 h is just below 5.25");
  assert.match(run(9, 80, { 36: 5.3 }), /^Kuvvetli yağış uyarısı: .* 5,3 mm \/ 3 saat \(5,25 mm ve üzeri\) tahmin ediliyor\.$/);
  // Slices are not summed: three 3.0 mm slices (9 mm in 9 h) raise nothing.
  assert.equal(run(9, 80, { 36: 3, 39: 3, 42: 3 }), "");
  // Snow / sleet: 0.5 mm per 3 h (sea-effect precipitation is light).
  assert.equal(run(0.5, 92, { 36: 0.4 }), "", "0.4 mm snow is below 0.5 mm");
  assert.match(run(0.5, 92, { 36: 0.5 }), /^Hafif kar uyarısı: .* 0,5 mm \/ 3 saat \(0,5 mm ve üzeri\) tahmin ediliyor\.$/);
  assert.match(run(2, 95, { 36: 0.6 }), /^Hafif sulu kar uyarısı: /);
  // A heavy fall of snow is never called light: 5.25 mm per 3 h is "kuvvetli" for snow as well.
  assert.match(run(0.5, 92, { 36: 5.3 }), /^Kuvvetli kar uyarısı: .* \/ 3 saat \(5,25 mm ve üzeri\)/);
  // Without humidity the type is unknown: the rain threshold applies.
  assert.equal(run(0.5, NaN, { 36: 3 }), "");
  assert.match(run(0.5, NaN, { 36: 6 }), /^Kuvvetli yağış uyarısı: /);
  // A minor early shower must not replace the real event; the earliest qualifying slice is named.
  const early = run(9, 80, { 18: 2.5, 36: 0, 69: 12.9, 72: 12.8, 75: 4.7 });
  assert.match(early, /^Kuvvetli yağış uyarısı: /);
  assert.match(early, /12,9 mm \/ 3 saat/);
  assert.doesNotMatch(early, /Perşembe/, "the early 2.5 mm shower is not the warning event");
  // Two qualifying events: the earlier one is reported.
  const two = run(9, 80, { 36: 6, 90: 12 });
  assert.match(two, /6 mm \/ 3 saat/);
}

// --- 3. Rain chart shares the temperature chart's hourly axis ----------------------------
{
  const hourMs = 3600000, windowMs = 24 * hourMs;
  const nowIso = "2026-12-07T05:04:00Z"; // 08:04 TSİ
  const RealDate = Date, fixed = RealDate.parse(nowIso);
  class FakeDate extends RealDate {
    constructor(...a) { a.length ? super(...a) : super(fixed); }
    static now() { return fixed; }
  }
  const nodes = {};
  const el = id => nodes[id] || (nodes[id] = { textContent: "", innerHTML: "", hidden: true, dataset: {} });
  const sandbox = context();
  Object.assign(sandbox, {
    $: el, Date: FakeDate,
    esc: v => String(v), timeTR: v => new RealDate(v).toISOString(),
    attachStationHistoryTooltip() {}, reading: v => (v === null || v === undefined || v === "" ? NaN : Number(v))
  });
  vm.runInContext(
    "const numeric=v=>typeof v==='number'&&Number.isFinite(v);\n" + fmtDef + "\n" +
    slice("function renderStationTemperatureTrend", "function renderStationRainTrend") +
    "\nthis.__api={renderStationTemperatureTrend,renderEyupsultanHourlyRain};",
    sandbox
  );
  const hourStart = Math.floor(fixed / hourMs) * hourMs; // 08:00 TSİ
  const temps = [], rains = [];
  for (let i = 0; i < 6 * 22; i++) { // 22 h of 10-minute temperature samples
    const t = new RealDate(fixed - i * 600000).toISOString();
    temps.push({ observed_at_utc: t, temperature_2m_c: 2 });
  }
  for (let h = 0; h < 22; h++) { // 22 h of hourly rain archive, last reading 08:04
    const t = new RealDate((h === 0 ? fixed : hourStart - h * hourMs + 50 * 60000)).toISOString();
    rains.push({ observed_at_utc: t, precipitation_1h_mm: h === 21 ? 1.4 : 0.1 });
  }
  const holderT = { innerHTML: "", querySelector: () => null }, holderR = { innerHTML: "", querySelector: () => null };
  el("station-temperature-trend"); nodes["station-temperature-trend"] = holderT;
  el("station-trend-meta");
  sandbox.__api.renderStationTemperatureTrend(temps, "Eyüpsultan");
  sandbox.__api.renderEyupsultanHourlyRain(rains, "Eyüpsultan", holderR, el("station-rain-meta"), { precipitation_1h_mm: 0.1, observed_at_utc: nowIso });
  const labels = html => [...html.matchAll(/text-anchor="middle">(\d\d:\d\d)<\/text>/g)].map(m => m[1]);
  const tempLabels = labels(holderT.innerHTML), rainLabels = labels(holderR.innerHTML);
  assert.ok(tempLabels.length >= 12, "temperature chart has hourly axis labels");
  assert.deepEqual(rainLabels, tempLabels, "rain and temperature charts must show the same time axis");
  assert.equal(rainLabels[0], "08:00");
  assert.equal(rainLabels[rainLabels.length - 1], "08:00");
  const badge = el("station-rain-range-badge");
  assert.match(badge.textContent, /^Arşivdeki 2\d saatte max 1,4 mm \/ 1 sa$|^24 saatte max 1,4 mm \/ 1 sa$/);
  assert.doesNotMatch(badge.textContent, /^24 saatte/, "a 22 h archive must not be called 24 h");
}

console.log("Station precipitation type, heavy-rain warning type and shared station chart axis passed.");
