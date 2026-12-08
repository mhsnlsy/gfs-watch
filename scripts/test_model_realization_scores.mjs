import assert from "node:assert/strict";
import { calculateModelRealization } from "./model_realization_score_core.mjs";

const start = Date.parse("2026-12-02T12:00:00Z"); // 15:00 TSİ
const t15 = Date.parse("2026-12-02T15:00:00Z"); // 18:00 TSİ
const t18 = Date.parse("2026-12-02T18:00:00Z"); // 21:00 TSİ
const t21 = Date.parse("2026-12-02T21:00:00Z"); // Future at scoring time
const iso = value => new Date(value).toISOString();

function point(valid, values = {}) {
  return {
    forecast_hour: (valid - start) / 3600000,
    valid_time_utc: iso(valid),
    temperature_2m_c: 10,
    wind_speed_10m_kmh: 20,
    wind_direction_10m_deg: 180,
    precipitation_6h_mm: 1,
    ...values
  };
}

function buildSnapshot() {
  const snapshot = {
    schema: "istanbul-model-realization.v1",
    started_at_utc: iso(start),
    frozen_at_utc: "2026-12-02T12:40:00Z",
    valid_until_utc: "2026-12-10T20:59:59Z",
    models: {}
  };
  for (const key of ["gfs", "ecmwf", "aifs", "aigfs"]) {
    snapshot.models[key] = {
      forecast_6_hourly: [
        point(start),
        point(t15),
        point(t18),
        point(t21)
      ]
    };
  }
  // AIFS and AIGFS are 6-hourly, so t15 is deliberately not a common time.
  for (const key of ["aifs", "aigfs"]) {
    snapshot.models[key].forecast_6_hourly = [
      point(start),
      point(t18),
      point(t21)
    ];
  }
  // ECMWF stores each 3-hour precipitation block separately. The two blocks
  // ending at 18Z and 21Z sum to 1 mm for the 6-hour window ending at 21Z.
  const ecmwf = snapshot.models.ecmwf.forecast_6_hourly;
  ecmwf.find(item => item.valid_time_utc === iso(t15)).precipitation_6h_mm = 0.4;
  ecmwf.find(item => item.valid_time_utc === iso(t15)).precipitation_interval_hours = 3;
  ecmwf.find(item => item.valid_time_utc === iso(t18)).precipitation_6h_mm = 0.6;
  ecmwf.find(item => item.valid_time_utc === iso(t18)).precipitation_interval_hours = 3;
  ecmwf.find(item => item.valid_time_utc === iso(t21)).precipitation_6h_mm = 0.2;
  ecmwf.find(item => item.valid_time_utc === iso(t21)).precipitation_interval_hours = 3;
  // GFS has the same 3-hour blocks but, like MeteoPT, no interval field.
  for (const item of snapshot.models.gfs.forecast_6_hourly) {
    item.precipitation_6h_mm = ecmwf.find(e => e.valid_time_utc === item.valid_time_utc).precipitation_6h_mm;
  }
  return snapshot;
}

const sample = {
  observed_at_utc: iso(t18),
  fetched_at_utc: "2026-12-02T18:01:00Z",
  temperature_c: 10,
  wind_speed_kmh: 20,
  wind_direction: 180,
  rain_6h_mm: 1
};

const run = calculateModelRealization;
// Fill the 6 hours before each reading with the same wind.
const windHistory = list => list.flatMap(item => Array.from({ length: 35 }, (_, i) => {
  const at = iso(Date.parse(item.observed_at_utc) - (i + 1) * 600000);
  return { observed_at_utc: at, fetched_at_utc: at, wind_speed_kmh: 20, wind_direction: 180 };
}));

const snapshot = buildSnapshot();
const result = calculateModelRealization(snapshot, [sample, ...windHistory([sample])], Date.parse("2026-12-02T19:10:00Z"));

for (const key of ["gfs", "ecmwf", "aifs", "aigfs"]) {
  assert.equal(result.observations.forecast_times_by_model[key], 1,
    "only the common 6-hour time after the start counts");
}
assert.equal(result.models.gfs.r.mae, 0, "two 3-hour GFS blocks are accumulated");
assert.equal(result.observations.matched_times_by_model.gfs, 1);
assert.equal(result.observations.matched_times_by_model.ecmwf, 1);
assert.equal(result.observations.matched_times_by_model.aifs, 1);
assert.equal(result.observations.matched_times_by_model.aigfs, 1);
for (const key of ["gfs", "ecmwf", "aifs", "aigfs"]) {
  const model = result.models[key];
  assert.equal(model.t.n, 1, key + " has the same one temperature pair");
  assert.equal(model.w.n, 1, key + " has the same one wind pair");
  assert.equal(model.r.n, 1, key + " has the same one rainfall pair");
  assert.equal(model.score, 100, key + " scores 100 for exact forecasts");
  assert.equal(model.provisional, true, "one observation is still provisional");
}
assert.equal(result.models.ecmwf.r.mae, 0,
  "two 3-hour ECMWF blocks are accumulated to the observed 6-hour amount");

const worse = buildSnapshot();
worse.models.aifs.forecast_6_hourly.find(item => item.valid_time_utc === iso(t18)).temperature_2m_c = 12;
worse.models.aifs.forecast_6_hourly.find(item => item.valid_time_utc === iso(t18)).wind_speed_10m_kmh = 30;
worse.models.aifs.forecast_6_hourly.find(item => item.valid_time_utc === iso(t18)).wind_direction_10m_deg = 270;
worse.models.aifs.forecast_6_hourly.find(item => item.valid_time_utc === iso(t18)).precipitation_6h_mm = 0;
const worseResult = calculateModelRealization(worse, [sample, ...windHistory([sample])], Date.parse("2026-12-02T19:10:00Z"));
assert.ok(worseResult.models.aifs.score < worseResult.models.gfs.score,
  "less accurate forecast receives a lower score");

// Per-day scores: one local day here, 100 for exact forecasts, lower for the worse AIFS.
assert.deepEqual(Object.keys(result.models.gfs.byDay), ["2026-12-02"]);
assert.equal(result.models.gfs.byDay["2026-12-02"].score, 100);
assert.equal(result.models.gfs.dailyAverage, 100, "daily average is the mean of the day scores");
assert.ok(worseResult.models.aifs.byDay["2026-12-02"].score < 100);
assert.equal(worseResult.models.aifs.dailyAverage, worseResult.models.aifs.byDay["2026-12-02"].score);

const noObservation = calculateModelRealization(snapshot, [], Date.parse("2026-12-02T19:10:00Z"));
assert.equal(noObservation.observations.matched_times_by_model.gfs, 0);
assert.equal(noObservation.models.gfs.score, null,
  "missing observations are not treated as zero-error matches");

// Repeated MGM polling rows for the same source observation time must use
// the latest captured reading, not the first (oldest) duplicate.
const duplicateNewer = {
  ...sample,
  fetched_at_utc: "2026-12-02T18:04:00Z",
  temperature_c: 9,
  wind_speed_kmh: 20,
  wind_direction: 180,
  rain_6h_mm: 1
};
const duplicateOlder = {
  ...sample,
  fetched_at_utc: "2026-12-02T18:02:00Z",
  temperature_c: 15,
  wind_speed_kmh: 30,
  wind_direction: 220,
  rain_6h_mm: 5
};
const duplicateResult = calculateModelRealization(
  snapshot, [duplicateNewer, duplicateOlder], Date.parse("2026-12-02T19:10:00Z")
);
assert.equal(duplicateResult.observations.unique_observation_times, 1);
assert.equal(duplicateResult.models.gfs.t.mae, 1,
  "latest captured value at the repeated MGM source time wins");

// A source observation more than 20 minutes away must not be forced into a
// forecast valid-time match; the next scheduled calculation can pick it up
// after a suitable reading is archived.
const outsideWindow = calculateModelRealization(snapshot, [{
  ...sample,
  observed_at_utc: iso(t18 - 21 * 60 * 1000),
  fetched_at_utc: iso(t18 - 20 * 60 * 1000)
}], Date.parse("2026-12-02T19:10:00Z"));
assert.equal(outsideWindow.observations.matched_times_by_model.gfs, 0);
assert.equal(outsideWindow.models.gfs.score, null,
  "a distant measurement is not used");

// 15Z exists only in GFS/ECMWF, so it must not score for anyone.
const offCycle = calculateModelRealization(snapshot,
  [{ ...sample, observed_at_utc: iso(t15), fetched_at_utc: iso(t15) }], Date.parse("2026-12-02T16:00:00Z"));
assert.equal(offCycle.models.gfs.score, null, "non-common times are not scored");

// A value missing in one model removes that time and field for all four.
const gap = buildSnapshot();
gap.models.aigfs.forecast_6_hourly.find(item => item.valid_time_utc === iso(t18)).precipitation_6h_mm = null;
const gapResult = calculateModelRealization(gap, [sample, ...windHistory([sample])], Date.parse("2026-12-02T19:10:00Z"));
for (const key of ["gfs", "ecmwf", "aifs", "aigfs"]) {
  assert.equal(gapResult.models[key].r, null);
  assert.equal(gapResult.models[key].t.n, 1);
}

assert.equal(result.final, false);
assert.equal(calculateModelRealization(snapshot, [sample], Date.parse("2026-12-13T00:00:00Z")).final, true);

// Wind is the 6-hour mean, not the reading at the valid time.
const gusty = run(snapshot, [{ ...sample, wind_speed_kmh: 56 }, ...windHistory([sample])], Date.parse("2026-12-02T19:10:00Z"));
assert.equal(gusty.models.gfs.w.speedMae, 1);
assert.equal(run(snapshot, [sample], Date.parse("2026-12-02T19:10:00Z")).models.gfs.w, null,
  "a window without enough readings is not scored");

// A time that is dry everywhere does not count for rain.
const dry = buildSnapshot();
for (const model of Object.values(dry.models)) for (const p of model.forecast_6_hourly) p.precipitation_6h_mm = 0;
assert.equal(run(dry, [{ ...sample, rain_6h_mm: 0 }], Date.parse("2026-12-02T19:10:00Z")).models.gfs.r, null);

// Upper air: scored at sounding times, only when all four have the value.
const aloftSnapshot = buildSnapshot();
const t00 = "2026-12-03T00:00:00.000Z";
for (const key of ["gfs", "ecmwf"]) {
  aloftSnapshot.models[key].forecast_6_hourly.push(point(Date.parse(t00), { temperature_850hpa_c: -2, temperature_500hpa_c: -24 }));
}
const upperFile = { models: Object.fromEntries(["aifs", "aigfs"].map(key => [key,
  { points: [{ valid_time_utc: t00, temperature_850hpa_c: -4, temperature_500hpa_c: null }] }])) };
const soundings = [{ nominal_time_utc: t00, levels: { tmp850mb: { value: -2 }, tmp500mb: { value: -24 } } }];
const aloft = run(aloftSnapshot, [], Date.parse("2026-12-03T05:00:00Z"), soundings, upperFile);
assert.equal(aloft.models.gfs.u850.score, 100);
assert.equal(aloft.models.aifs.u850.score, 50);
assert.equal(aloft.models.gfs.u500, null);
assert.equal(aloft.observations.last_sounding_score_time_utc, t00);
assert.equal(aloft.observations.last_station_score_time_utc, null);
const weighted = run(aloftSnapshot, [sample, ...windHistory([sample])], Date.parse("2026-12-03T05:00:00Z"), soundings, upperFile).models.aifs;
assert.ok(Math.abs(weighted.score -
  (25 * (weighted.t.score + weighted.r.score) + 15 * (weighted.w.score + weighted.u850.score)) / 80) < 1e-9);

const windSnapshot = buildSnapshot();
for (const model of Object.values(windSnapshot.models)) {
  model.forecast_6_hourly.push(point(Date.parse(t00), { wind_speed_850hpa_kmh: 40, wind_direction_850hpa_deg: 10 }));
}
const wind850 = run(windSnapshot, [], Date.parse("2026-12-03T05:00:00Z"),
  [{ nominal_time_utc: t00, levels: { wspd850mb: { value: 45 }, wdir850mb: { value: 350 } } }]);
assert.equal(wind850.models.gfs.w850.score, (50 + 60) / 2);

console.log("Model realization scoring tests passed.");
