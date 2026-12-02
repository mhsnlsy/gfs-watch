// One-time capture of AIFS/AIGFS 850/500 hPa values from the SAME runs that were frozen.
import fs from "node:fs";
const BASE = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const OUT = "site/data/model-realization-upper.json";
const frozen = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
if (frozen && Object.values(frozen.models).every(model => model.points.some(p => p.wind_speed_850hpa_kmh != null))) {
  console.log("Upper-air capture already frozen.");
  process.exit(0);
}
const snapshot = JSON.parse(fs.readFileSync("site/data/model-realization-snapshot.json", "utf8"));
const response = await fetch(BASE + "/ai/verification?freeze=" + Date.now());
if (!response.ok) throw new Error("HTTP " + response.status);
const doc = await response.json();
const models = {};
for (const key of ["aifs", "aigfs"]) {
  const wanted = Date.parse(snapshot.models[key].run_id_utc);
  const run = (doc.models?.[key]?.runs || []).find(item => Date.parse(item.run_id_utc) === wanted);
  const points = (run?.radiosonde_forecast_6_hourly || []).map(p => ({
    valid_time_utc: p.valid_time_utc,
    temperature_850hpa_c: p.temperature_850hpa_c ?? null,
    temperature_500hpa_c: p.temperature_500hpa_c ?? null
  }));
  if (!points.some(p => p.temperature_850hpa_c !== null && p.temperature_500hpa_c !== null)) {
    throw new Error(key + ": frozen run " + snapshot.models[key].run_id_utc + " has no upper-air values");
  }
  // 850 hPa wind lives in the 3-hour table rows of the same run (to F+180).
  const winds = new Map((run.forecast_3_hourly || []).map(p => [Date.parse(p.valid_time_utc), p]));
  for (const point of points) {
    const row = winds.get(Date.parse(point.valid_time_utc));
    point.wind_speed_850hpa_kmh = row?.wind_speed_850hpa_kmh ?? null;
    point.wind_direction_850hpa_deg = row?.wind_direction_850hpa_deg ?? null;
  }
  if (!points.some(p => p.wind_speed_850hpa_kmh !== null)) throw new Error(key + ": no 850 hPa wind in frozen run");
  // Values already frozen are never replaced; only the missing wind is added.
  const kept = frozen?.models[key].points.map(old => {
    const added = points.find(p => Date.parse(p.valid_time_utc) === Date.parse(old.valid_time_utc));
    return { ...old, wind_speed_850hpa_kmh: added?.wind_speed_850hpa_kmh ?? null,
      wind_direction_850hpa_deg: added?.wind_direction_850hpa_deg ?? null };
  });
  models[key] = { run_id_utc: run.run_id_utc, points: kept || points };
}
fs.writeFileSync(OUT, JSON.stringify({ captured_at_utc: frozen?.captured_at_utc || new Date().toISOString(),
  wind_captured_at_utc: new Date().toISOString(), models }, null, 1) + "\n");
console.log("Captured upper-air values.");
