import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/weather-alerts.js", "utf8");
const listeners = {};
const sandbox = {
  window: { setInterval() {} },
  document: {
    readyState: "loading",
    addEventListener(name, callback) { listeners[name] = callback; },
    getElementById() { return null; }
  },
  fetch: async () => { throw new Error("not called in evaluator test"); },
  console: { warn() {} }
};
vm.runInNewContext(source, sandbox);
const api = sandbox.window.__ISTANBUL_HAVASI_ALERTS__;
assert.ok(api && typeof api.evaluateForecast === "function");

const now = Date.parse("2026-12-01T12:00:00Z");
const point = (hours, values = {}) => ({
  forecast_hour: hours,
  valid_time_utc: new Date(now + hours * 3600000).toISOString(),
  temperature_2m_c: 4,
  humidity_2m_percent: 80,
  temperature_850hpa_c: -3,
  snowln: 1200,
  precipitation_6h_mm: 0,
  ...values
});
const doc = {
  schema: "gfs-watch.forecast.v1",
  run_id_utc: "2026-12-01T06:00:00Z",
  forecast_horizon_hours: 180,
  forecast_6_hourly: [
    point(3, { temperature_2m_c: 5, precipitation_6h_mm: 1.2 }),
    point(24, { temperature_2m_c: 7, precipitation_6h_mm: 0.8 }),
    point(48, { temperature_2m_c: 2, precipitation_6h_mm: 0 }),
    point(144, {
      temperature_2m_c: 0,
      humidity_2m_percent: 100,
      temperature_850hpa_c: -10,
      snowln: 50,
      precipitation_6h_mm: 0.6
    }),
    point(180, {
      temperature_2m_c: 0,
      humidity_2m_percent: 100,
      temperature_850hpa_c: -10,
      snowln: 20,
      precipitation_6h_mm: 1.5
    })
  ]
};
const result = api.evaluateForecast(doc, now);
assert.equal(result.rainPointCount, 3, "only precipitation points inside the next 120 hours count");
assert.equal(result.rainTotalMm, 2, "120-hour precipitation is summed");
assert.ok(result.temperatureDays.length >= 2, "five-day temperature groups are created from forecast rows");
assert.equal(result.snowAlerts.length, 1, "snow signal is only surfaced inside the next seven days");
assert.equal(result.snowAlerts[0].snowline, 50);
assert.equal(api.evaluateForecast({ forecast_6_hourly: [point(24)] }, now).snowAlerts.length, 0,
  "no snow section is generated when the combined snow setup is absent");
console.log("Weather alerts: 120-hour rain, 5-day temperatures and 7-day snow criteria passed.");
