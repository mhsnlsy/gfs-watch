// One-time capture of AIFS/AIGFS 850/500 hPa values from the SAME runs that were frozen.
import fs from "node:fs";
const BASE = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const OUT = "site/data/model-realization-upper.json";
if (fs.existsSync(OUT)) { console.log("Upper-air capture already frozen."); process.exit(0); }
const snapshot = JSON.parse(fs.readFileSync("site/data/model-realization-snapshot.json", "utf8"));
const response = await fetch(BASE + "/ai/verification?table=0&freeze=" + Date.now());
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
  models[key] = { run_id_utc: run.run_id_utc, points };
}
fs.writeFileSync(OUT, JSON.stringify({ captured_at_utc: new Date().toISOString(), models }, null, 1) + "\n");
console.log("Captured upper-air values.");
