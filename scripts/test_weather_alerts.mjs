import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const plain = html => String(html).replace(/<span class="weather-alert-model">([^<]+)<\/span>/g, "$1: ").replace(/<\/span><\/span>/g, "\n").replace(/<[^>]+>/g, "");

const rulesSource = fs.readFileSync("site/precipitation-type.js", "utf8");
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
vm.runInNewContext(rulesSource, sandbox);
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
  temperature_2m_c: 3.0,
  humidity_2m_percent: 85,
  temperature_850hpa_c: -5,
  snowln: 750,
  precipitation_6h_mm: 0.8,
  wind_speed_10m_kmh: 25,
  wind_direction_10m_deg: 35,
  wind_speed_850hpa_kmh: 25,
  wind_direction_850hpa_deg: 35
})]), now, sea);
assert.equal(mixed.snowAlerts.length, 1);
assert.match(mixed.snowAlerts[0].type, /Deniz etkili sulu kar/);
assert.equal(mixed.snowAlerts[0].level, "Düşük");
assert.ok(mixed.snowAlerts[0].reasons.some(reason => reason.includes("Wet-bulb 0,9°C'nin üzerinde, 2 m sıcaklığı 3,2°C'nin altında")));
assert.ok(mixed.snowAlerts[0].reasons.some(reason => reason.includes("Deniz etkisi")));

// User rule (2026-12-11): 2 m temperature 3.2 °C or above is rain, so no sleet alert
// for the ECMWF 13 Dec 03 row (T2m 5.4 °C, RH 73 %, wet-bulb about 2.9 °C).
const warmRow = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 5.4,
  humidity_2m_percent: 73,
  temperature_850hpa_c: -5,
  snowln: 250,
  precipitation_6h_mm: 0.8,
  wind_speed_10m_kmh: 16,
  wind_direction_10m_deg: 176
})]), now, sea);
assert.equal(warmRow.snowAlerts.length, 0);

// Marine support requires both wind layers >20 km/h and both directions northerly.
{
  const marineBase = point(48, {
    temperature_2m_c: 3.0, humidity_2m_percent: 85,
    temperature_850hpa_c: -5, snowln: 750, precipitation_6h_mm: 0.8,
    wind_speed_10m_kmh: 25, wind_direction_10m_deg: 35,
    wind_speed_850hpa_kmh: 25, wind_direction_850hpa_deg: 35
  });
  assert.equal(api.scoreSnowPotential({ ...marineBase, wind_speed_10m_kmh: 20 }, 14.2).marineSupport, false);
  assert.equal(api.scoreSnowPotential({ ...marineBase, wind_speed_850hpa_kmh: 20 }, 14.2).marineSupport, false);
  assert.equal(api.scoreSnowPotential({ ...marineBase, wind_direction_10m_deg: 180 }, 14.2).marineSupport, false);
  assert.equal(api.scoreSnowPotential({ ...marineBase, wind_direction_850hpa_deg: 180 }, 14.2).marineSupport, false);
  assert.equal(api.scoreSnowPotential({ ...marineBase, wind_speed_10m_kmh: 20.1, wind_speed_850hpa_kmh: 20.1 }, 14.2).marineSupport, true);
}


// A south wind must not be treated as a marine snow contribution.
const south = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.0,
  humidity_2m_percent: 85,
  temperature_850hpa_c: -5,
  snowln: 750,
  precipitation_6h_mm: 0.8,
  wind_speed_10m_kmh: 25,
  wind_direction_10m_deg: 180,
  wind_speed_850hpa_kmh: 25,
  wind_direction_850hpa_deg: 180
})]), now, sea);
assert.ok(south.snowAlerts.length === 0 || !south.snowAlerts[0].marineSupport);

// Wind alone, without precipitation, must not create a snow or sleet alert.
const noPrecip = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.0,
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


// 2 m temperature 3.2 °C is rain (not below 3.2); 3.1 °C saturated is still sleet.
const atLimit = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.2,
  humidity_2m_percent: 100,
  temperature_850hpa_c: -5,
  snowln: 300,
  precipitation_6h_mm: 1.0,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 35
})]), now, sea);
assert.equal(atLimit.snowAlerts.length, 0, "3.2 °C at 2 m is rain");
const belowLimit = api.evaluateForecast(doc([point(48, {
  temperature_2m_c: 3.1,
  humidity_2m_percent: 100,
  temperature_850hpa_c: -5,
  snowln: 300,
  precipitation_6h_mm: 1.0,
  wind_speed_10m_kmh: 14,
  wind_direction_10m_deg: 35
})]), now, sea);
assert.equal(belowLimit.snowAlerts.length, 1, "3.1 °C at 2 m with wet-bulb above 0.9 °C is sleet");

// Any wet-bulb value above 3.5 °C must produce rain, even with a strong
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


// An AIFS-only snow signal must still create a visible day when ECMWF forecasts dry weather.
{
  const target = point(24, { precipitation_6h_mm: 0 });
  const aifsPoint = {
    valid_time_utc: target.valid_time_utc,
    temperature_2m_c: 0.4,
    humidity_2m_percent: 100,
    temperature_850hpa_c: -8,
    snowln_m: 100,
    precipitation_6h_mm: 1.2,
    precipitation_interval_hours: 6
  };
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = {
    models: { aifs: { runs: [{
      run_id_utc: "2026-12-01T06:00:00Z",
      forecast_3_hourly: [aifsPoint]
    }] } }
  };
  const aifsOnly = api.evaluateForecast(doc([target]), now, sea);
  assert.equal(aifsOnly.snowAlerts.length, 0, "ECMWF itself does not issue a snow alert in this case");
  assert.equal(aifsOnly.days.length, 1, "AIFS-only snow is included in the day list");
  assert.match(plain(api.daySummary(aifsOnly.days[0].steps)), /ECMWF: kar \/ sulu kar yok/);
  assert.match(plain(api.daySummary(aifsOnly.days[0].steps)), /AIFS: \d\d–\d\d kar/);
  assert.doesNotMatch(api.daySummary(aifsOnly.days[0].steps), /kar sinyali|ayrıca gösteriyor|farklı düşünüyor/);
  assert.match(api.leadSentence(aifsOnly.days), /Yalnızca AIFS/);
  assert.equal(aifsOnly.aifsCheckedSteps, 1, "AIFS comparison coverage is counted");
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = null;
}

const aifsMixed = api.classifyAifsPoint({
  temperature_2m_c: 3.0, humidity_2m_percent: 85,
  precipitation_6h_mm: 0.7,
  temperature_850hpa_c: -5
});
assert.equal(aifsMixed.summary, "Sulu kar ihtimali");

const aifsRain = api.classifyAifsPoint({
  temperature_2m_c: 4.1, humidity_2m_percent: 100,
  precipitation_6h_mm: 0.8,
  temperature_850hpa_c: -7
});
assert.equal(aifsRain.summary, "Yağmur");

const aifsMissingRain = api.classifyAifsPoint({
  temperature_2m_c: 4.3, humidity_2m_percent: 90,
  precipitation_6h_mm: null,
  temperature_850hpa_c: -6.6
});
assert.equal(aifsMissingRain.summary, "Yağış verisi yok");
assert.equal(api.shortAifsLabel("Sulu kar ihtimali"), "Sulu kar");

const aifsSnow = api.classifyAifsPoint({
  temperature_2m_c: 0.4, humidity_2m_percent: 100,
  precipitation_6h_mm: 1.0,
  temperature_850hpa_c: -8
});
assert.equal(aifsSnow.summary, "Kar ihtimali");

const aifsAtLimit = api.classifyAifsPoint({
  temperature_2m_c: 3.0, humidity_2m_percent: 95,
  precipitation_6h_mm: 0.5,
  temperature_850hpa_c: -5
});
assert.equal(aifsAtLimit.summary, "Sulu kar ihtimali");
const aifsAtUpperSleetLimit = api.classifyAifsPoint({
  temperature_2m_c: 3.5, humidity_2m_percent: 100,
  precipitation_6h_mm: 0.5
});
assert.equal(aifsAtUpperSleetLimit.summary, "Yağmur", "2 m temperature 3.2 °C or above is rain");


// Below 3.2 °C at 2 m, wet-bulb decides snow vs sleet; 2 m temperature also controls accumulation.
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 3.0, humidity_2m_percent: 40,
  precipitation_6h_mm: 0.4
}).summary, "Kar ihtimali");
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 0.7, humidity_2m_percent: 95,
  precipitation_6h_mm: 0.4
}).sticks, true);
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 0.8, humidity_2m_percent: 95,
  precipitation_6h_mm: 0.4
}).sticks, false);
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 1.0, humidity_2m_percent: 95,
  precipitation_6h_mm: 0.4
}).sticks, false);
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 0.4, humidity_2m_percent: 95,
  precipitation_6h_mm: 0.4
}).sticks, true);


// AIFS row: 2.5 °C and 24 km/h wind -> snow that settles a little.
const aifsLightSettling = api.classifyAifsPoint({
  temperature_2m_c: 2.5, humidity_2m_percent: 60, wind_speed_10m_kmh: 24,
  precipitation_6h_mm: 2.0
});
assert.equal(aifsLightSettling.summary, "Kar ihtimali");
assert.equal(aifsLightSettling.settling, "light");
assert.equal(aifsLightSettling.sticks, true);
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 2.5, humidity_2m_percent: 60, wind_speed_10m_kmh: 9.4,
  precipitation_6h_mm: 2.0
}).settling, "none");
assert.equal(api.classifyAifsPoint({
  temperature_2m_c: 3.1, humidity_2m_percent: 40, wind_speed_10m_kmh: 24,
  precipitation_6h_mm: 2.0
}).settling, "none");

assert.equal(api.shortSnowLabel({ category: "mixed", marineSupport: true, type: "Deniz etkili sulu kar ihtimali" }), "Deniz etkili sulu kar");
assert.equal(api.shortSnowLabel({ category: "mixed", marineSupport: false, type: "Sulu kar ihtimali" }), "Sulu kar");
assert.equal(api.shortSnowLabel({ category: "snow", marineSupport: false, type: "Kar ihtimali" }), "Kar");
assert.equal(api.shortSnowLabel({ category: "snow", marineSupport: true, type: "Deniz etkili kar ihtimali" }), "Deniz etkili kar");
assert.match(api.conciseReason({
  category: "mixed", marineSupport: true, temp2: 3.0, wet: 1.7, temp850: -8.2, snowline: 100
}), /^sulu kar sıcaklık aralığı/);

assert.ok(!styles.includes(".weather-alert-strip") && !styles.includes(".weather-alert-table"), "boxes, strips and tables are gone");
assert.ok(styles.includes(".weather-alert-snow-day{margin:0 0 6px"), "each day is one plain line");
assert.ok(!styles.includes(".weather-alert-models"), "legacy stacked model cards are gone");
assert.ok(source.includes("Sınırlayıcı etken yok"), "every alert card keeps a note line");

// Time-range strip: 3-hour ECMWF slices, grouped into runs, with AIFS 6-hour handling.
{
  const base = Date.parse("2026-12-01T12:00:00Z"); // 15:00 TSİ
  const cold = { temperature_2m_c: 1.2, temperature_850hpa_c: -9, humidity_2m_percent: 85, snowln: 100 };
  const mk = (h, v) => ({ ...point(h), precipitation_interval_hours: 3, ...v });
  const pts = [];
  for (let h = 3; h <= 24; h += 3) pts.push(mk(h, h >= 12 && h <= 18 ? { ...cold, precipitation_6h_mm: 1.2 } : {}));
  // AIFS: rain only at 6-hourly endpoints (every other 3-hourly row carries null).
  const aifsRows = [];
  for (let h = 0; h <= 30; h += 3) {
    const endpoint = h % 6 === 0;
    aifsRows.push({
      valid_time_utc: new Date(now + h * 3600000).toISOString(),
      temperature_2m_c: 1.5, humidity_2m_percent: 85, temperature_850hpa_c: -9, snowln_m: 100,
      wind_speed_10m_kmh: 20, precipitation_6h_mm: endpoint ? 1.0 : null, precipitation_interval_hours: 6
    });
  }
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = { models: { aifs: { runs: [
    { run_id_utc: "2026-12-01T06:00:00Z", forecast_3_hourly: aifsRows }] } } };
  const res = api.evaluateForecast(doc(pts), base, sea);
  assert.ok(res.days.length >= 1 && res.days.every(day =>
    day.steps.some(s => s.cat === "mixed" || s.cat === "snow" || s.aifsCat === "mixed" || s.aifsCat === "snow")
  ), "a displayed day must contain a snow/sleet signal from at least one model");
  const day = res.days.find(item => item.steps.some(step => step.cat === "mixed" || step.cat === "snow"));
  for (const step of day.steps) assert.equal(step.endStamp - step.startStamp, 3 * 3600000, "slices are 3 hours");
  for (const step of day.steps) assert.equal(step.startStamp, step.stamp, "a table row starts its slice (06 means 06–09)");
  assert.ok(day.steps.some(step => step.cat === "none"), "dry slices stay visible");
  // Same rule as the model table: AIFS rain only at the native 6-hour endpoints.
  const endpoint = day.steps.find(step => step.aifs && step.aifs.window);
  assert.ok(endpoint && endpoint.aifs.window.from === endpoint.stamp &&
    endpoint.aifs.window.to - endpoint.aifs.window.from === 6 * 3600000 && endpoint.aifs.precip === 1, "endpoint keeps the 6-hour total");
  const half = day.steps.find(step => step.aifs && !step.aifs.window);
  assert.ok(half && half.aifs.precip === null && half.aifsCat === null, "half-step has no AIFS rain and no verdict");
  const html = plain(api.renderDay(day));
  assert.ok(!/<table|weather-alert-cell|<button/.test(html), "a day is plain text");
  assert.ok(html.includes("ECMWF:") && html.includes("AIFS:"), "both models are presented under clear labels");
  assert.ok(/(sulu kar|kar) \((düşük|orta|yüksek)/.test(html), "ECMWF likelihood is written in plain language: " + html);
  const firstSnowy = day.steps.find(step => step.cat === "mixed" || step.cat === "snow");
  const localStart = String(new Date(firstSnowy.stamp).getUTCHours()).padStart(2, "0");
  assert.ok(html.includes(localStart + "–"), "the table row labelled 06 is the 06–09 slice, so a run starts at the row label (table clock, no +3 h)");
  assert.ok(api.leadSentence(res.days).includes("En belirgin ihtimal (ECMWF)"), "lead sentence identifies ECMWF plainly");
  assert.equal(day.steps.length <= 8, true);

  // Missing AIFS precipitation is never counted as agreement.
  assert.equal(api.aifsCategory({ summary: "Yağış verisi yok" }), null);
  assert.equal(api.aifsCategory(null), null);
  assert.equal(api.aifsCategory({ summary: "Karla karışık yağmur ihtimali" }), "mixed");
  assert.ok(plain(api.daySummary(day.steps)).includes("ECMWF:"));
  assert.ok(plain(api.daySummary(day.steps)).includes("AIFS:"));

  // When models disagree, spell out both actual predictions and the relevant hours.
  const disagreeSteps = [
    api.buildStep({
      point: point(48, {
        temperature_2m_c: 2, humidity_2m_percent: 90,
        temperature_850hpa_c: -7, snowln: 200, precipitation_6h_mm: 1,
        precipitation_interval_hours: 3
      }),
      stamp: Date.parse("2026-12-03T12:00:00Z"), hours: 3
    }, { category: "mixed", type: "Sulu kar ihtimali", level: "Düşük", score: 5, rain: 1,
      temp2: 2, wet: 1, temp850: -7, snowline: 200 }, {
      summary: "Yağmur", precip: 1, window: { from: Date.parse("2026-12-03T12:00:00Z"), to: Date.parse("2026-12-03T18:00:00Z"), mm: 1 }
    }, "2026-12-03"),
    api.buildStep({
      point: point(51, {
        temperature_2m_c: 2, humidity_2m_percent: 90,
        temperature_850hpa_c: -7, snowln: 200, precipitation_6h_mm: 1,
        precipitation_interval_hours: 3
      }),
      stamp: Date.parse("2026-12-03T15:00:00Z"), hours: 3
    }, { type: "Karla karışık yağmur ihtimali", level: "Düşük", score: 5, rain: 1,
      temp2: 2, wet: 1, temp850: -7, snowline: 200 }, {
      summary: "Yağmur", precip: 1, window: { from: Date.parse("2026-12-03T15:00:00Z"), to: Date.parse("2026-12-03T21:00:00Z"), mm: 1 }
    }, "2026-12-03")
  ];
  const differenceText = plain(api.daySummary(disagreeSteps));
  assert.match(differenceText, /Ayrışma: /);
  assert.match(differenceText, /ECMWF sulu kar, AIFS yağmur/);
  assert.doesNotMatch(differenceText, /farklı düşünüyor|kar sinyali/);

  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = null;
  const noAi = api.evaluateForecast(doc(pts), base, sea).days[0];
  assert.ok(!api.renderDay(noAi).includes("aynı fikirde"), "no AIFS data is never reported as agreement");
  assert.ok(!Object.prototype.hasOwnProperty.call(res, "otherDays"), "non-snow days are not part of the alert result");
assert.ok(!source.includes("Kar beklenmeyen günler:"), "the card never lists days without a snow/sleet signal");
}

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
    /ECMWF: 00–03 kar \(Düşük; tutması zor\) · 03–06 kar \(Düşük; zeminde tutabilir\)/,
    "ECMWF parentheticals end their own sentences and separate settling states");
  assert.match(summary,
    /AIFS: 00–06 kar \(tutması zor\) · 06–12 kar \(zeminde tutabilir\)/,
    "AIFS parentheticals end their own sentences and separate settling states");
  assert.doesNotMatch(summary, /00–06 \(zeminde|06–12 \(zeminde/,
    "settling notes must not interrupt a time-range phrase");

  // Light settling is a third state, separate from "tutabilir" and "tutması zor".
  const lightSteps = [
    {
      cat: "snow", level: "Düşük", startStamp: start, endStamp: start + 3 * hour,
      sticks: true, settling: "light", gfs: { sticks: true, settling: "light", rain: 1 },
      aifsCat: "snow", aifs: { sticks: true, settling: "light", window: { from: start, to: start + 6 * hour } }
    },
    {
      cat: "snow", level: "Düşük", startStamp: start + 3 * hour, endStamp: start + 6 * hour,
      sticks: true, settling: "sticks", gfs: { sticks: true, settling: "sticks", rain: 1 },
      aifsCat: "snow", aifs: { sticks: true, settling: "sticks", window: { from: start + 6 * hour, to: start + 12 * hour } }
    }
  ];
  const lightSummary = plain(api.daySummary(lightSteps));
  assert.match(lightSummary, /ECMWF: 00–03 kar \(Düşük; zeminde az tutar\) · 03–06 kar \(Düşük; zeminde tutabilir\)/);
  assert.match(lightSummary, /AIFS: 00–06 kar \(zeminde az tutar\) · 06–12 kar \(zeminde tutabilir\)/);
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
    /ECMWF: 00–06 kar \(00–03 orta, 03–06 düşük; zeminde tutabilir\)/,
    "adjacent ECMWF snow periods with different chances stay in one sentence");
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

// The panel reads the ECMWF package (same flat fields as its forecast_6_hourly timeline) plus MeteoPT GFS.
{
  assert.ok(source.includes('"/api/ecmwf/latest"') && source.includes('"/gfs/latest?runs=4"'), "snow scenario loads ECMWF and the shared GFS document");
  assert.ok(source.includes('"gfs-watch.ecmwf-eps.v1"'), "ECMWF package schema is required");
  const ecmwfDoc = {
    schema: "gfs-watch.ecmwf-eps.v1",
    run_id_utc: "2026-12-01T00:00:00+00:00",
    forecast_horizon_hours: 360,
    forecast_6_hourly: [point(24, {
      temperature_2m_c: 0, humidity_2m_percent: 100, temperature_850hpa_c: -10, snowln: 50,
      precipitation_6h_mm: 1.2, precipitation_interval_hours: 3, wind_speed_850hpa_kmh: 30, wind_direction_850hpa_deg: 10
    })]
  };
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = { checked_at_utc: "2026-12-01T10:00:00Z", models: { aifs: { runs: [] } } };
  const ecmwfResult = api.evaluateForecast(ecmwfDoc, now, sea);
  assert.equal(ecmwfResult.snowAlerts.length, 1, "ECMWF snow signal creates the alert");
  assert.equal(ecmwfResult.runId, "2026-12-01T00:00:00+00:00");
  assert.equal(ecmwfResult.aifsCheckedAt, "2026-12-01T10:00:00Z", "AIFS check time comes from the AIFS document");
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = null;
}

// The panel covers 15 days with the same rules: ECMWF six-hour steps after F144, and AIFS from its
// six-hour series after the F180 table ends.
{
  const cold = { temperature_2m_c: 0, humidity_2m_percent: 100, temperature_850hpa_c: -10, snowln: 50, precipitation_6h_mm: 1.2 };
  const row = h => point(h, { ...cold, snowln_m: 50, precipitation_interval_hours: 6 });
  const run = { run_id_utc: new Date(now).toISOString(), forecast_3_hourly: [], forecast_6_hourly: [] };
  for (let h = 3; h <= 180; h += 3) run.forecast_3_hourly.push(h % 6 ? { ...row(h), precipitation_6h_mm: null } : row(h));
  // A different verdict inside the table range proves the table still wins up to F180.
  for (let h = 6; h <= 360; h += 6) run.forecast_6_hourly.push(h <= 180 ? { ...row(h), precipitation_6h_mm: 0 } : row(h));
  const pts = [];
  for (let h = 3; h <= 360; h += h < 144 ? 3 : 6) pts.push(row(h));
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = { models: { aifs: { runs: [run] } } };
  const steps = api.evaluateForecast(doc(pts), now, sea).days.flatMap(day => day.steps);
  const last = steps[steps.length - 1];
  assert.equal(last.stamp, now + 360 * 3600000, "the panel reaches exactly 15 days");
  assert.equal(last.cat, "snow");
  assert.equal(steps[steps.length - 2].endStamp - steps[steps.length - 2].startStamp, 6 * 3600000);
  for (const step of steps.filter(s => (s.stamp - now) % (6 * 3600000) === 0))
    assert.equal(step.aifsCat, "snow", "AIFS verdict at F" + (step.stamp - now) / 3600000);
  // Without the tail AIFS is reported as missing, never as dry.
  delete run.forecast_6_hourly;
  const short = api.evaluateForecast(doc(pts), now, sea).days;
  assert.match(plain(api.daySummary(short[short.length - 1].steps)), /AIFS: veri yok/);
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = null;
}

// Three-model comparison: GFS has its own row, day eligibility, disagreement and lead.
{
  const cold = { temperature_2m_c: 0, humidity_2m_percent: 100, temperature_850hpa_c: -10, snowln: 50, precipitation_6h_mm: 1.2 };
  const rain = { temperature_2m_c: 8, humidity_2m_percent: 85, precipitation_6h_mm: 2 };
  const at = (lead, values) => point(lead, values);
  const series = (wet, step) => { const out = []; for (let h = 3; h <= 360; h += h < 144 ? 3 : step) out.push(at(h, wet(h) || {})); return out; };
  // now = 12Z, so F300 is 14 Dec 00 and F306 is 14 Dec 06.
  const ec = series(h => h === 300 ? cold : null, 6);
  const gfsRain = series(h => h === 300 || h === 303 ? rain : null, 3);
  sandbox.window.__ISTANBUL_HAVASI_AIFS_DOC__ = null;
  let r = api.evaluateForecast(doc(ec), now, sea, doc(gfsRain));
  assert.equal(r.days.length, 1);
  let text = plain(api.renderDay(r.days[0]));
  assert.match(text, /ECMWF: 00–06 kar[^]*AIFS: veri yok[^]*GFS: kar \/ sulu kar yok/);
  assert.match(text, /Ayrışma: 00–06 ECMWF kar, GFS yağmur/);
  assert.match(plain(api.leadSentence(r.days)), /\(ECMWF\): .*GFS bu saatlerde yağmur bekliyor/);
  // Snow only in GFS still creates a day and is the lead.
  r = api.evaluateForecast(doc(series(() => null, 6)), now, sea, doc(series(h => h === 303 ? cold : null, 3)));
  assert.equal(r.days.length, 1, "a GFS-only signal is listed");
  text = plain(api.renderDay(r.days[0]));
  assert.match(text, /ECMWF: kar \/ sulu kar yok[^]*GFS: 03–06 kar/);
  assert.match(text, /Ayrışma: 00–06 ECMWF yağış yok, GFS kar/);
  assert.match(plain(api.leadSentence(r.days)), /\(GFS\): .*ECMWF bu saatlerde yağış beklemiyor/);
  // Agreement leaves no disagreement line; missing GFS is "veri yok", never dry.
  r = api.evaluateForecast(doc(ec), now, sea, doc(series(h => h === 300 || h === 303 ? cold : null, 3)));
  assert.doesNotMatch(plain(api.renderDay(r.days[0])), /Ayrışma/);
  assert.match(plain(api.leadSentence(r.days)), /GFS de aynı saatlerde kar veriyor/);
  r = api.evaluateForecast(doc(ec), now, sea, null);
  assert.equal(r.secondAvailable, false);
  assert.match(plain(api.renderDay(r.days[0])), /GFS: veri yok/);
}

// A partly published GFS cycle keeps its own hours; the previous complete cycle fills the far days.
{
  const mk = (run, last, mm) => {
    const pts = [];
    for (let h = 3; h <= last; h += 3) pts.push({ valid_time_utc: new Date(run + h * 3600000).toISOString(), forecast_hour: h, precipitation_6h_mm: mm });
    return { schema: "gfs-watch.forecast.v1", run_id_utc: new Date(run).toISOString(), forecast_6_hourly: pts };
  };
  const old = mk(now - 6 * 3600000, 384, 2);
  const partial = { ...mk(now, 180, 1), comparison_runs: [mk(now, 180, 1), old] };
  const merged = api.gfsDocument(partial);
  assert.equal(merged.run_id_utc, partial.run_id_utc);
  assert.equal(merged.tail_run_id_utc, old.run_id_utc);
  const stamps = merged.forecast_6_hourly.map(p => Date.parse(p.valid_time_utc));
  assert.equal(stamps.length, 126, "F003–F378 without gaps or duplicates");
  assert.ok(stamps.every((s, i) => i === 0 || s - stamps[i - 1] === 3 * 3600000));
  assert.equal(merged.forecast_6_hourly[59].precipitation_6h_mm, 1);
  assert.equal(merged.forecast_6_hourly[60].precipitation_6h_mm, 2);
  const full = api.gfsDocument({ ...mk(now, 384, 1), comparison_runs: [old] });
  assert.equal(full.tail_run_id_utc, null, "a complete cycle is used alone");
}

console.log("Weather alerts: adjacent GFS probability ranges and exact AIFS six-hour windows passed.");
