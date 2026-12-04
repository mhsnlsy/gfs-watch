import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const rulesSource = fs.readFileSync("site/precipitation-type.js", "utf8");
const alertsSource = fs.readFileSync("site/koy-weather-alerts.js", "utf8");
const tableSource = fs.readFileSync("site/forecast-model-table.js", "utf8");
assert.ok(tableSource.includes("window.__KOY_FORECAST_MODEL_TABLE__ = snapshot"));
assert.ok(tableSource.includes('"koy-forecast-model-table-updated"'));
assert.ok(tableSource.includes('buildThreeHourlyRows(gfsRun, "gfs")'));
assert.ok(tableSource.includes('buildThreeHourlyRows(aifsRun, "aifs")'));
assert.ok(alertsSource.includes('const TABLE_EVENT = "koy-forecast-model-table-updated"'));
assert.ok(!alertsSource.includes("meteopt-f180-live"), "alerts must not use the separate legacy GFS endpoint");
assert.ok(!alertsSource.includes("weather-alerts="), "alerts must not initiate duplicate forecast requests");

const sandbox = {
  window: { setInterval() {}, addEventListener() {}, dispatchEvent() {} },
  document: {
    readyState: "loading",
    addEventListener() {},
    getElementById() { return null; }
  },
  console: { warn() {} },
  CustomEvent: class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = init && init.detail; }
  }
};
vm.runInNewContext(rulesSource, sandbox);
vm.runInNewContext(alertsSource, sandbox);
const api = sandbox.window.__KOY_HAVASI_ALERTS__;
assert.ok(api && typeof api.evaluateTableSnapshot === "function");

const runId = "2026-12-04T00:00:00Z";
const now = Date.parse(runId);
const coordinates = { latitude: 40.95568999978863, longitude: 39.00662467093394 };
const gfsRows = [];
const aifsRows = [];
for (let lead = 3; lead <= 180; lead += 3) {
  const valid = new Date(now + lead * 3600000).toISOString();
  const coldEvent = lead === 24;
  gfsRows.push({
    forecast_hour: lead, valid_time_utc: valid,
    temperature_2m_c: coldEvent ? 1.5 : 7,
    humidity_2m_percent: coldEvent ? 95 : 75,
    temperature_850hpa_c: coldEvent ? -10 : 1,
    snowln_m: coldEvent ? 50 : 1400,
    precipitation_3h_mm: coldEvent ? 1.2 : 0,
    precipitation_6h_mm: null, wind_speed_10m_kmh: 8,
    wind_direction_10m_deg: 180, precipitation_interval_hours: 3
  });
  aifsRows.push({
    forecast_hour: lead, valid_time_utc: valid,
    temperature_2m_c: coldEvent ? 1.5 : 7,
    humidity_2m_percent: coldEvent ? 95 : 75,
    temperature_850hpa_c: coldEvent ? -8 : 1,
    snowln_m: coldEvent ? 100 : 1400,
    precipitation_6h_mm: lead % 6 === 0 ? (coldEvent ? 1.0 : 0) : null,
    precipitation_interval_hours: 6, wind_speed_10m_kmh: 8
  });
}
const gfsRun = { run_id_utc: runId, forecast_6_hourly: [{ forecast_hour: 180 }] };
const aifsRun = { run_id_utc: runId, forecast_3_hourly: aifsRows };
const snapshot = {
  version: 1, locationName: "koy", coordinates,
  docs: {
    gfs: { location: coordinates, checked_at_utc: runId },
    aifs: { location: coordinates, models: { aifs: { runs: [aifsRun] } } }
  },
  runs: { gfs: [gfsRun], aifs: [aifsRun] },
  rows: { gfs: gfsRows, aifs: aifsRows }, errors: {}
};

assert.equal(api.isKoyTableSnapshot(snapshot), true);
const gfsDoc = api.gfsForecastFromTable(snapshot);
assert.equal(gfsDoc.location.latitude, coordinates.latitude);
assert.equal(gfsDoc.location.longitude, coordinates.longitude);
assert.equal(gfsDoc.forecast_3_hourly.length, 60);
assert.equal(gfsDoc.forecast_3_hourly.find(row => row.forecast_hour === 24).precipitation_3h_mm, 1.2);

const result = api.evaluateTableSnapshot(snapshot, now);
assert.ok(result, "the table snapshot should produce a seven-day alert evaluation");
assert.equal(result.snowAlerts.length, 1);
assert.equal(result.snowAlerts[0].type, "Kar ihtimali");
assert.equal(result.snowAlerts[0].sticks, true, "1.5 °C inclusive surface-temperature limit allows settling with a precipitation-cooling allowance");
assert.ok(result.days.length > 0);
assert.ok(api.daySummary(result.days[0].steps).includes("AIFS:"), "AIFS summary remains alongside GFS");

const wrongPoint = {
  ...snapshot,
  docs: { ...snapshot.docs, gfs: { location: { latitude: 41.014, longitude: 28.95 } } }
};
assert.equal(api.gfsForecastFromTable(wrongPoint), null, "a different model point must never be consumed");
assert.equal(api.evaluateTableSnapshot({ ...snapshot, locationName: "istanbul" }, now), null);

{
  const start = Date.parse("2026-12-04T00:00:00Z");
  const hour = 3600000;
  const parentheticalSteps = [
    {
      cat: "snow", level: "Düşük", startStamp: start, endStamp: start + 3 * hour,
      sticks: false, gfs: { sticks: false, rain: 1 },
      aifsCat: "snow", aifs: { sticks: false, window: { from: start, to: start + 6 * hour } }
    },
    {
      cat: "snow", level: "Düşük", startStamp: start + 3 * hour, endStamp: start + 6 * hour,
      sticks: true, gfs: { sticks: true, rain: 1 },
      aifsCat: "snow", aifs: { sticks: true, window: { from: start + 6 * hour, to: start + 12 * hour } }
    }
  ];
  const summary = api.daySummary(parentheticalSteps);
  assert.match(summary,
    /GFS: 03–06 saatlerinde Düşük olasılıklı kar \(zeminde tutma ihtimali daha düşük\)\. 06–09 saatlerinde Düşük olasılıklı kar \(zeminde tutması bekleniyor\)\./,
    "GFS parentheticals end their own sentences and separate settling states");
  assert.match(summary,
    /AIFS: 03–09 saatlerinde kar ihtimali \(zeminde tutma ihtimali daha düşük\)\. 09–15 saatlerinde kar ihtimali \(zeminde tutması bekleniyor\)\./,
    "AIFS parentheticals end their own sentences and separate settling states");
  assert.doesNotMatch(summary, /03–09 \(zeminde|09–15 \(zeminde/,
    "settling notes must not interrupt a time-range phrase");
}


{
  function createHashBoot(hash) {
    const listeners = {};
    const button = {
      attributes: { "aria-expanded": "false" },
      listeners: {},
      getAttribute(name) { return this.attributes[name] ?? null; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { this.listeners[name] = callback; }
    };
    const panel = { hidden: true };
    const status = { hidden: true, textContent: "" };
    const elements = {
      "weather-alerts-toggle": button,
      "weather-alerts-panel": panel,
      "weather-alerts-status": status
    };
    const window = {
      location: { hash },
      setInterval() {},
      addEventListener(name, callback) { listeners[name] = callback; },
      dispatchEvent() {}
    };
    const sandbox = {
      window,
      document: {
        readyState: "complete",
        addEventListener() {},
        getElementById(id) { return elements[id] || null; }
      },
      console: { warn() {} },
      CustomEvent: class CustomEvent {
        constructor(type, init) { this.type = type; this.detail = init && init.detail; }
      }
    };
    vm.runInNewContext(rulesSource, sandbox);
    vm.runInNewContext(alertsSource, sandbox);
    return { button, panel, listeners, window };
  }

  const directLink = createHashBoot("#weather-alerts");
  assert.equal(directLink.button.getAttribute("aria-expanded"), "true",
    "opening /koy#weather-alerts directly expands the alert panel");
  assert.equal(directLink.panel.hidden, false,
    "the alert panel is visible for a direct hash link");

  const hashChange = createHashBoot("");
  assert.equal(hashChange.panel.hidden, true,
    "without the alerts hash the panel preserves its normal collapsed state");
  hashChange.window.location.hash = "#weather-alerts";
  hashChange.listeners.hashchange();
  assert.equal(hashChange.button.getAttribute("aria-expanded"), "true",
    "changing the hash to #weather-alerts expands the panel");

  hashChange.button.listeners.click();
  assert.equal(hashChange.panel.hidden, true,
    "the normal toggle still closes the panel");
  hashChange.window.location.hash = "#other-section";
  hashChange.listeners.hashchange();
  assert.equal(hashChange.panel.hidden, true,
    "unrelated hashes do not force the panel open");
}


{
  const start = Date.parse("2026-12-03T21:00:00Z"); // 00:00 TSİ
  const hour = 3600000;
  const adjacentSnowSteps = [
    {
      cat: "snow", level: "orta", startStamp: start, endStamp: start + 3 * hour,
      sticks: true, gfs: { sticks: true, rain: 1 }, aifsCat: null, aifs: null
    },
    {
      cat: "snow", level: "düşük", startStamp: start + 3 * hour, endStamp: start + 6 * hour,
      sticks: true, gfs: { sticks: true, rain: 1 }, aifsCat: null, aifs: null
    }
  ];
  const summary = api.daySummary(adjacentSnowSteps);
  assert.match(summary,
    /GFS: 00–03 orta, 03–06 düşük olasılıklı kar \(zeminde tutması bekleniyor\)\./,
    "adjacent GFS snow periods with different chances stay in one sentence");
}

{
  const stamp = Date.parse("2026-12-04T00:00:00Z");
  const aifsDoc = {
    models: { aifs: { runs: [{
      run_id_utc: "2026-12-04T00:00:00Z",
      forecast_3_hourly: [0, 6].map(offset => ({
        valid_time_utc: new Date(stamp + offset * 3600000).toISOString(),
        temperature_2m_c: 0.4,
        humidity_2m_percent: 100,
        temperature_850hpa_c: -8,
        precipitation_6h_mm: 0.8,
        // Older/foreign metadata must not turn the native six-hour amount into a 24h window.
        precipitation_interval_hours: 24
      }))
    }] } }
  };
  const slice = api.aifsSliceAt(aifsDoc, stamp);
  const nextSlice = api.aifsSliceAt(aifsDoc, stamp + 6 * 3600000);
  assert.equal(slice.category, "snow");
  assert.equal(slice.window.to - slice.window.from, 6 * 3600000,
    "AIFS native six-hour rainfall is displayed as an exact six-hour window");
  assert.equal(nextSlice.window.to - nextSlice.window.from, 6 * 3600000);
  const aifsSummary = api.daySummary([
    { cat: "none", startStamp: stamp, endStamp: stamp + 3 * 3600000,
      gfs: { rain: 0 }, aifs: slice, aifsCat: "snow" },
    { cat: "none", startStamp: stamp + 6 * 3600000, endStamp: stamp + 9 * 3600000,
      gfs: { rain: 0 }, aifs: nextSlice, aifsCat: "snow" }
  ]);
  assert.match(aifsSummary,
    /AIFS: 03–09 saatlerinde kar ihtimali \\(zeminde tutması bekleniyor\\)\\. 09–15 saatlerinde kar ihtimali \\(zeminde tutması bekleniyor\\)\\./,
    "AIFS keeps both consecutive native six-hour periods as explicit six-hour windows");
  assert.doesNotMatch(aifsSummary, /03–03|09–09/,
    "AIFS must never render zero-duration clock ranges");
}

console.log("Köy snow alerts: adjacent GFS probability ranges and exact AIFS six-hour windows passed.");
