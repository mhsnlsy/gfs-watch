import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/weather-alerts.js", "utf8");
const styles = fs.readFileSync("site/home.css", "utf8");
const sandbox = {
  window: { setInterval() {} },
  document: {
    readyState: "loading",
    addEventListener() {},
    getElementById() { return null; }
  },
  fetch: async () => { throw new Error("not called in evaluator test"); },
  console: { warn() {} }
};
vm.runInNewContext(source, sandbox);
const api = sandbox.window.__ISTANBUL_HAVASI_ALERTS__;
assert.ok(api && typeof api.evaluateForecast === "function");

const now = Date.parse("2026-12-01T12:00:00Z");
const sea = {
  schema: "istanbul-north-sst.v1",
  average_c: 14.2,
  updated_at_utc: new Date(now - 2 * 3600000).toISOString(),
  valid_at_utc: new Date(now - 2 * 3600000).toISOString()
};
const point = (hours, values = {}) => ({
  forecast_hour: hours,
  valid_time_utc: new Date(now + hours * 3600000).toISOString(),
  temperature_2m_c: 5,
  humidity_2m_percent: 75,
  temperature_850hpa_c: -2,
  snowln: 1200,
  precipitation_6h_mm: 0,
  wind_speed_10m_kmh: 6,
  wind_direction_10m_deg: 180,
  ...values
});
const doc = (points) => ({
  schema: "gfs-watch.forecast.v1",
  run_id_utc: "2026-12-01T06:00:00Z",
  forecast_horizon_hours: 180,
  forecast_6_hourly: points
});

// Strong near-surface cold profile remains classified as a snow possibility.
const strong = api.evaluateForecast({
  ...doc([point(24, {
    temperature_2m_c: 0,
    humidity_2m_percent: 100,
    temperature_850hpa_c: -10,
    snowln: 50,
    precipitation_6h_mm: 1.2
  })])
}, now, sea);
assert.equal(strong.snowAlerts.length, 1);
assert.equal(strong.snowAlerts[0].type, "Kar ihtimali");

// Marginal surface temperatures plus northerly wind and warm sea should
// retain a low-probability sea-effect sleet/snow-mix signal.
const mixed = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.8,
  humidity_2m_percent: 85,
  temperature_850hpa_c: -5,
  snowln: 750,
  precipitation_6h_mm: 0.8,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 35
})]), now, sea);
assert.equal(mixed.snowAlerts.length, 1);
assert.match(mixed.snowAlerts[0].type, /Deniz etkili karla karışık yağmur/);
assert.equal(mixed.snowAlerts[0].level, "Düşük");
assert.ok(mixed.snowAlerts[0].reasons.some(reason => reason.includes("üst sınıra yakın")));
assert.ok(mixed.snowAlerts[0].reasons.some(reason => reason.includes("Deniz etkisi")));

// A south wind must not be treated as a marine snow contribution.
const south = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.8,
  humidity_2m_percent: 85,
  temperature_850hpa_c: -5,
  snowln: 750,
  precipitation_6h_mm: 0.8,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 180
})]), now, sea);
assert.ok(south.snowAlerts.length === 0 || !south.snowAlerts[0].marineSupport);

// Wind alone, without precipitation, must not create a snow or sleet alert.
const noPrecip = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.8,
  humidity_2m_percent: 85,
  temperature_850hpa_c: -5,
  snowln: 750,
  precipitation_6h_mm: 0,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 35
})]), now, sea);
assert.equal(noPrecip.snowAlerts.length, 0);

// Outside the WNW–N–ENE sector, no sea-effect support is awarded.
assert.equal(api.isNortherly(35), true);
assert.equal(api.isNortherly(180), false);
assert.equal(api.isNortherly(270), false);


 // Warm rain with no upper-air, wet-bulb, snowline or sea-effect support
 // must remain an ordinary rain event, not a snow possibility.
 const warmRain = api.evaluateForecast(doc([point(48, {
   temperature_2m_c: 8,
   humidity_2m_percent: 85,
   temperature_850hpa_c: 2,
   snowln: 1800,
   precipitation_6h_mm: 1.2,
   wind_speed_10m_kmh: 14,
   wind_direction_10m_deg: 180
 })]), now, sea);
 assert.equal(warmRain.snowAlerts.length, 0);


// 4.0 °C is included in the accepted range.
const atLimit = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 4.0,
  humidity_2m_percent: 95,
  temperature_850hpa_c: -5,
  snowln: 300,
  precipitation_6h_mm: 1.0,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 35
})]), now, sea);
assert.equal(atLimit.snowAlerts.length, 1, "4.0 °C is inclusive");

// Any value above 4.0 °C must not produce snow/sleet, even with a strong
// northerly wind, warm sea and upper-air cold signal.
for (const temp of [4.1, 5.0, 6.4, 8.0]) {
  const aboveLimit = api.evaluateForecast(doc([point(48, {
    temperature_2m_c: temp,
    humidity_2m_percent: 95,
    temperature_850hpa_c: -7,
    snowln: 100,
    precipitation_6h_mm: 1.5,
    wind_speed_10m_kmh: 31,
    wind_direction_10m_deg: 35
  })]), now, sea);
  assert.equal(aboveLimit.snowAlerts.length, 0, temp + " °C must not create a snow/sleet alert");
}


const aifsMixed = api.classifyAifsPoint({
  temperature_2m_c: 3.6,
  precipitation_6h_mm: 0.7,
  temperature_850hpa_c: -5
});
assert.equal(aifsMixed.summary, "Karla karışık yağmur ihtimali");

const aifsRain = api.classifyAifsPoint({
  temperature_2m_c: 4.1,
  precipitation_6h_mm: 0.8,
  temperature_850hpa_c: -7
});
assert.equal(aifsRain.summary, "Yağmur");

const aifsMissingRain = api.classifyAifsPoint({
  temperature_2m_c: 4.3,
  precipitation_6h_mm: null,
  temperature_850hpa_c: -6.6
});
assert.equal(aifsMissingRain.summary, "Yağış verisi yok");
assert.equal(api.shortAifsLabel("Karla karışık yağmur ihtimali"), "Karla karışık yağmur");

const aifsSnow = api.classifyAifsPoint({
  temperature_2m_c: 1.2,
  precipitation_6h_mm: 1.0,
  temperature_850hpa_c: -8
});
assert.equal(aifsSnow.summary, "Kar ihtimali");

const aifsAtLimit = api.classifyAifsPoint({
  temperature_2m_c: 4.0,
  precipitation_6h_mm: 0.5,
  temperature_850hpa_c: -5
});
assert.equal(aifsAtLimit.summary, "Karla karışık yağmur ihtimali");


assert.equal(api.shortSnowLabel({ marineSupport: true, type: "Deniz etkili karla karışık yağmur ihtimali" }), "Deniz etkili karla karışık yağmur");
assert.equal(api.shortSnowLabel({ marineSupport: false, type: "Karla karışık yağmur ihtimali" }), "Karla karışık yağmur");
assert.equal(api.shortSnowLabel({ marineSupport: false, type: "Kar ihtimali" }), "Kar");
assert.equal(api.shortSnowLabel({ marineSupport: true, type: "Kar ihtimali" }), "Kar");
assert.match(api.conciseReason({
  marineSupport: true, temp2: 3.5, wet: 1.7, temp850: -8.2, snowline: 100
}), /deniz etkisini destekliyor · yüzey sıcaklığı sınırda/);

assert.match(styles, /\.weather-alert-models\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/,
  "mobile layout keeps GFS and AIFS visible side by side from 360px");
assert.match(styles, /\\.weather-alert-metrics\\{[^}]*grid-template-columns:repeat\\(2,minmax\\(0,1fr\\)\\)/,
  "mobile model cards use a compact two-column metric grid");
assert.match(styles, /\.weather-alert-metric>strong\{font-size:10px/,
  "metric values remain readable on mobile");
assert.match(styles, /\.weather-alert-models\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/,
  "model comparison uses two visible columns on mobile");
console.log("Weather alerts: compact mobile GFS/AIFS comparison and concise rationale passed.");
