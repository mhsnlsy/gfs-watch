// Tahminleri ve gerçekleşen ölçümleri site/data/forecast-archive/ altında kalıcı olarak biriktirir.
// Canlı servisler yalnızca son haftaları tutar; bu arşiv hiçbir kaydı silmez.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import {
  MODELS, SCHEMA, addForecast, addObservations, compactRun, counts, fromPairs, serialize,
  sondeObservations, stamp, stampMs, stationObservations,
} from "./forecast_archive_core.mjs";

const DIR = "site/data/forecast-archive";
const SITE = "https://istanbulunhavasi.com";
const DIRECT = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const now = Date.now();
const problems = [];

async function live(label, ...urls) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of urls) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(120000), headers: { "User-Agent": "Istanbul-Havasi/1.0 forecast archive" } });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const doc = await response.json();
        if (!doc || doc.ok === false) throw new Error(doc?.error || "boş yanıt");
        return doc;
      } catch (error) { last = error; }
    }
    await new Promise(resolve => setTimeout(resolve, 5000 * (attempt + 1)));
  }
  problems.push(`${label}: ${last?.message || last}`);
  return null;
}
const local = path => {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { problems.push(`${path}: ${error.message}`); return null; }
};

const archive = {};
mkdirSync(DIR, { recursive: true });
for (const name of readdirSync(DIR).filter(file => /^\d{4}-\d{2}\.json$/.test(file))) {
  const doc = JSON.parse(readFileSync(`${DIR}/${name}`, "utf8")); // bozuk arşivin üstüne yazma: hata ver ve dur
  if (doc.schema !== SCHEMA) throw new Error(`${name}: beklenmeyen şema`);
  archive[doc.month] = doc;
}
const before = counts(archive);

// 1) Eski balon eşleşmeleri (kalite denetimli IGRA) önce gelir.
for (const path of ["site/data/model-score-backfill.json", "site/data/ai-score-backfill.json"]) {
  const old = fromPairs(local(path)?.pairs);
  addObservations(archive, old.observations);
  for (const [model, runs] of Object.entries(old.forecasts)) {
    for (const [key, values] of Object.entries(runs)) addForecast(archive, model, key, values);
  }
}
addObservations(archive, sondeObservations(local("site/data/radiosonde-observations.json")?.soundings));

// 2) İstasyon. Servis en fazla 20.000 satırı en eskiden başlayarak verir: 600 saat bu sınırın altındadır.
// İlk kurulumda en eski blok da alınır.
const station = await live("istasyon", `${SITE}/api/history/eyupsultan?hours=600`);
addObservations(archive, stationObservations(station?.samples, now));
if (!before.observations) {
  const oldest = await live("istasyon (en eski)", `${SITE}/api/history/eyupsultan?hours=8760`);
  addObservations(archive, stationObservations(oldest?.samples, now));
}

// 3) Model çalışmaları.
const [gfs, ecmwf, ai] = await Promise.all([
  live("GFS", `${SITE}/gfs/verification`, `${DIRECT}/gfs/verification`),
  live("ECMWF", `${SITE}/ecmwf/verification`, `${DIRECT}/ecmwf/verification`),
  live("AIFS/AIGFS", `${SITE}/ai/verification?table=0`, `${DIRECT}/ai/verification?table=0`),
]);
const stored = local("site/data/ai-model-runs.json");
const runs = {
  gfs: gfs?.comparison_runs || [],
  ecmwf: ecmwf?.runs || [],
  aifs: [...(stored?.models?.aifs?.runs || []), ...(ai?.models?.aifs?.runs || [])],
  aigfs: [...(stored?.models?.aigfs?.runs || []), ...(ai?.models?.aigfs?.runs || [])],
};
for (const model of MODELS) {
  for (const run of runs[model]) {
    const time = Date.parse(run?.run_id_utc || "");
    if (Number.isFinite(time)) addForecast(archive, model, stamp(time), compactRun(run));
  }
}

const after = counts(archive);
if (after.observations < before.observations || after.forecasts < before.forecasts) {
  throw new Error("Arşiv küçülemez: " + JSON.stringify({ before, after }));
}
const months = Object.keys(archive).sort();
let changed = false;
for (const name of months) {
  const path = `${DIR}/${name}.json`, text = serialize(archive[name]);
  JSON.parse(text);
  if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
  writeFileSync(path, text);
  changed = true;
}
const latest = Object.fromEntries(MODELS.map(model => [model,
  months.flatMap(name => Object.keys(archive[name].forecasts[model] || {})).sort().at(-1) || null]));
const observed = months.flatMap(name => Object.entries(archive[name].observations));
const last = variable => observed.filter(([, values]) => variable in values).map(([key]) => key).sort().at(-1) || null;
const latestObservation = { station: last("tmp2m"), sonde: last("tmp850mb") };
if (changed || !existsSync(`${DIR}/index.json`)) {
  writeFileSync(`${DIR}/index.json`, JSON.stringify({
    schema: SCHEMA, updated_at_utc: new Date(now).toISOString(), months, latest_run: latest,
    latest_observation: latestObservation, counts: after,
  }, null, 1) + "\n");
}
for (const [label, key, hours] of [...MODELS.map(model => [model, latest[model], 48]),
  ["istasyon ölçümü", latestObservation.station, 24], ["balon ölçümü", latestObservation.sonde, 96]]) {
  if (!key || now - stampMs(key) > hours * 3600000) problems.push(`${label}: son kayıt ${key || "yok"}`);
}
console.log(JSON.stringify({ before, after, latest, latestObservation, months, problems }, null, 1));
if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `problems=${problems.join(" | ").replace(/\n/g, " ")}\n`, { flag: "a" });
