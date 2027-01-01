import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
// Köy koordinatı depoda yoktur; sahte test değerleri sunucunun yazdığı data-latitude/longitude gibi gelir.
const TEST_KOY = { latitude: "40.123456", longitude: "39.654321" };
const koyPoint = id => id === "kar-penceresi" ? { dataset: TEST_KOY } : null;
const plain = html => String(html).replace(/<span class="weather-alert-model">([^<]+)<\/span>/g, "$1: ").replace(/<\/span><\/span>/g, "\n").replace(/<[^>]+>/g, "");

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
    getElementById(id) { return koyPoint(id); }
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
const coordinates = { latitude: Number(TEST_KOY.latitude), longitude: Number(TEST_KOY.longitude) };
const gfsRows = [];
const aifsRows = [];
for (let lead = 3; lead <= 180; lead += 3) {
  const valid = new Date(now + lead * 3600000).toISOString();
  const coldEvent = lead === 24;
  gfsRows.push({
    forecast_hour: lead, valid_time_utc: valid,
    temperature_2m_c: coldEvent ? 0.4 : 7,
    humidity_2m_percent: coldEvent ? 95 : 75,
    temperature_850hpa_c: coldEvent ? -10 : 1,
    snowln_m: coldEvent ? 50 : 1400,
    precipitation_3h_mm: coldEvent ? 1.2 : 0,
    precipitation_6h_mm: null, wind_speed_10m_kmh: 8,
    wind_direction_10m_deg: 180, precipitation_interval_hours: 3
  });
  aifsRows.push({
    forecast_hour: lead, valid_time_utc: valid,
    temperature_2m_c: coldEvent ? 0.4 : 7,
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
assert.equal(result.snowAlerts[0].sticks, true, "2 m temperature at or below 0.7 °C allows settling");
assert.ok(result.days.length > 0);
assert.ok(plain(api.daySummary(result.days[0].steps)).includes("AIFS:"), "AIFS summary remains alongside GFS");

// Köy compares ECMWF, AIFS and GFS over 14 days; GFS continues past the F180 table from the same run.
{
  const cold = { temperature_2m_c: 0.4, humidity_2m_percent: 95, temperature_850hpa_c: -10, snowln: 50, precipitation_6h_mm: 1.2, wind_speed_10m_kmh: 8 };
  const mild = { ...cold, temperature_2m_c: 7, humidity_2m_percent: 75, precipitation_6h_mm: 0 };
  const row = (h, wet) => ({ forecast_hour: h, valid_time_utc: new Date(now + h * 3600000).toISOString(), ...(wet ? cold : mild) });
  const gfsLong = [], ecLong = [], aifsLong = [];
  for (let h = 3; h <= 384; h += 3) gfsLong.push(row(h, h === 300 || h === 303));
  for (let h = 3; h <= 360; h += h < 144 ? 3 : 6) ecLong.push(row(h, h === 300));
  for (let h = 6; h <= 360; h += 6) aifsLong.push(row(h, h === 300));
  const ecRun = { run_id_utc: runId, location: coordinates, forecast_6_hourly: ecLong };
  const long = {
    ...snapshot,
    docs: { ...snapshot.docs, ecmwf: { location: coordinates } },
    runs: { gfs: [{ ...gfsRun, forecast_6_hourly: gfsLong }], aifs: [{ ...aifsRun, forecast_6_hourly: aifsLong }], ecmwf: [ecRun] }
  };
  const res = api.evaluateTableSnapshot(long, now);
  assert.equal(res.secondRunId, runId);
  const day = res.days[res.days.length - 1];
  assert.equal(day.key, "2026-12-16", "F300 is inside the fourteen-day panel");
  const text = plain(api.renderDay(day));
  assert.match(text, /ECMWF: 12–18 kar[^]*AIFS: 12–18 kar[^]*GFS: 12–18 kar/);
  assert.doesNotMatch(text, /Ayrışma/);
  const foreign = { ...long, docs: { ...long.docs, ecmwf: { location: { latitude: 41.014, longitude: 28.95 } } } };
  assert.equal(api.ecmwfForecastFromTable(foreign), null, "ECMWF of another point is never consumed");
  assert.match(plain(api.renderDay(api.evaluateTableSnapshot(foreign, now).days[0])), /ECMWF: veri yok/);
}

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
  const summary = plain(api.daySummary(parentheticalSteps));
  assert.match(summary,
    /GFS: 00–03 kar \(Düşük; tutması zor\) · 03–06 kar \(Düşük; zeminde tutabilir\)/,
    "GFS parentheticals end their own sentences and separate settling states");
  assert.match(summary,
    /AIFS: 00–06 kar \(tutması zor\) · 06–12 kar \(zeminde tutabilir\)/,
    "AIFS parentheticals end their own sentences and separate settling states");
  assert.doesNotMatch(summary, /00–06 \(zeminde|06–12 \(zeminde/,
    "settling notes must not interrupt a time-range phrase");

  // Light settling (≤ 3.0 °C and 10 m wind 10 km/h or more) is its own third state.
  const lightSteps = [
    {
      cat: "snow", level: "Düşük", startStamp: start, endStamp: start + 3 * hour,
      sticks: true, settling: "light", gfs: { sticks: true, settling: "light", rain: 1 },
      aifsCat: "snow", aifs: { sticks: true, settling: "light", window: { from: start, to: start + 6 * hour } }
    }
  ];
  const lightSummary = plain(api.daySummary(lightSteps));
  assert.match(lightSummary, /GFS: 00–03 kar \(Düşük; zeminde az tutar\)/);
  assert.match(lightSummary, /AIFS: 00–06 kar \(zeminde az tutar\)/);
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
        getElementById(id) { return elements[id] || koyPoint(id); }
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
  const start = Date.parse("2026-12-04T00:00:00Z"); // 00 on the model-table clock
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
  const summary = plain(api.daySummary(adjacentSnowSteps));
  assert.match(summary,
    /GFS: 00–06 kar \(00–03 orta, 03–06 düşük; zeminde tutabilir\)/,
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
  assert.equal(slice.window.from, stamp, "the total on the 00 row falls after 00 and covers 00–06 (row label = period start)");
  assert.equal(nextSlice.window.to - nextSlice.window.from, 6 * 3600000);
  const aifsSummary = plain(api.daySummary([
    { cat: "none", startStamp: stamp, endStamp: stamp + 3 * 3600000,
      gfs: { rain: 0 }, aifs: slice, aifsCat: "snow" },
    { cat: "none", startStamp: stamp + 6 * 3600000, endStamp: stamp + 9 * 3600000,
      gfs: { rain: 0 }, aifs: nextSlice, aifsCat: "snow" }
  ]));
  assert.match(aifsSummary,
    /AIFS: 00–12 kar \(zeminde tutabilir\)/,
    "consecutive AIFS six-hour windows with the same verdict merge into one range");
  assert.doesNotMatch(aifsSummary, /00–00|06–06/,
    "AIFS must never render zero-duration clock ranges");
  // A full day of identical AIFS windows reads "gün boyu", never 00–00.
  const fullDay = plain(api.daySummary([0, 6, 12, 18].map(offset => ({
    cat: "none", startStamp: stamp + offset * 3600000, endStamp: stamp + (offset + 3) * 3600000,
    gfs: { rain: 0 }, aifsCat: "mixed",
    aifs: { sticks: false, window: { from: stamp + offset * 3600000, to: stamp + (offset + 6) * 3600000 } }
  }))));
  assert.match(fullDay, /AIFS: gün boyu sulu kar/);
  assert.doesNotMatch(fullDay, /00–00/);
  // Mixed then snow stays in clock order instead of grouping by type.
  const ordered = plain(api.daySummary([
    { cat: "none", startStamp: stamp, endStamp: stamp + 3 * 3600000, gfs: { rain: 0 }, aifsCat: "mixed",
      aifs: { window: { from: stamp, to: stamp + 6 * 3600000 } } },
    { cat: "none", startStamp: stamp + 6 * 3600000, endStamp: stamp + 9 * 3600000, gfs: { rain: 0 }, aifsCat: "snow",
      aifs: { sticks: false, window: { from: stamp + 6 * 3600000, to: stamp + 12 * 3600000 } } }
  ]));
  assert.match(ordered, /AIFS: 00–06 sulu kar · 06–12 kar \(tutması zor\)/);
}

{
  // Rows copied from the Köy AIFS table: the label is the valid time and the period STARTS at it.
  const run = Date.parse("2026-12-06T12:00:00Z");
  const row = (lead, t2, rh, p, t850) => ({
    valid_time_utc: new Date(run + lead * 3600000).toISOString(), forecast_hour: lead,
    temperature_2m_c: t2, humidity_2m_percent: rh, temperature_850hpa_c: t850,
    precipitation_6h_mm: p, wind_speed_10m_kmh: 15
  });
  const doc = { models: { aifs: { runs: [{ run_id_utc: "2026-12-06T12:00:00Z", forecast_3_hourly: [
    row(72, 3.4, 51, 0.0, -3.6), row(78, 1.5, 66, 1.1, -5.2), row(84, 0.0, 64, 1.3, -6.0),
    row(90, -0.4, 54, 0.1, -5.3), row(96, 3.7, 44, 0.0, -3.9)
  ] } ] } } };
  const at = (day, hour) => Date.parse("2026-12-" + day + "T" + hour + ":00:00Z");
  const step = (day, hour) => {
    const stamp = at(day, hour);
    const aifs = api.aifsSliceAt(doc, stamp);
    return { cat: "none", startStamp: stamp, endStamp: stamp + 3 * 3600000, gfs: { rain: 0 },
      aifs, aifsCat: aifs ? aifs.category : null };
  };
  const wed = plain(api.daySummary([step("09", "12"), step("09", "18")]));
  // 1.5 °C with 15 km/h wind (≥ 10 km/h) settles a little.
  assert.match(wed, /AIFS: 18–24 kar \(zeminde az tutar\)/, "1,1 mm on the Wed 18 row falls after 18");
  const thu = plain(api.daySummary([step("10", "00"), step("10", "06"), step("10", "12")]));
  assert.match(thu, /AIFS: 00–12 kar \(zeminde tutabilir\)/,
    "1,3 mm on the Thu 00 row falls after 00; the 06 row continues it");
}

console.log("Köy snow alerts: adjacent GFS probability ranges and exact AIFS six-hour windows passed.");
