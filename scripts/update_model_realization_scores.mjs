import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { calculateModelRealization } from "./model_realization_score_core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_PATH = path.join(ROOT, "site", "data", "model-realization-snapshot.json");
const OUTPUT_PATH = path.join(ROOT, "site", "data", "model-realization-scores.json");
const STATION_URL = process.env.STATION_HISTORY_URL ||
  "https://istanbulunhavasi.com/api/history/eyupsultan?hours=384";

async function fetchJsonWithRetry(url, attempts = 4) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache",
          "User-Agent": "Istanbul-Havasi-Model-Realization/1.0"
        }
      });
      if (!response.ok) throw new Error("HTTP " + response.status + " · " + url);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, attempt * 5000));
    }
  }
  throw lastError || new Error("Veri alınamadı: " + url);
}

function main() {
  if (!fs.existsSync(SNAPSHOT_PATH)) throw new Error("Dondurulmuş tahmin dosyası bulunamadı.");
  const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8"));
  if (snapshot.schema !== "istanbul-model-realization.v1") {
    throw new Error("Dondurulmuş tahmin dosyasının şeması beklenen sürümde değil.");
  }

  return fetchJsonWithRetry(STATION_URL).then(history => {
    if (history.ok === false) throw new Error(history.error || "Eyüpsultan ölçüm servisi hata döndürdü.");
    if (!Array.isArray(history.samples)) throw new Error("Eyüpsultan servisinde samples dizisi yok.");

    const now = Date.now();
    const result = calculateModelRealization(snapshot, history.samples, now);
    result.station.updated_at_utc = history.updated_at_utc || null;
    result.station.latest_observation_utc = history.samples
      .map(sample => sample.observed_at_utc || sample.source_observed_at_utc || "")
      .filter(Boolean)
      .sort()
      .at(-1) || null;

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2) + "\n");

    console.log(JSON.stringify({
      updated_at_utc: result.updated_at_utc,
      station_samples: result.observations.fetched_samples,
      common_forecast_times: result.observations.forecast_common_times,
      matched_times: result.observations.matched_times,
      unmatched_times: result.observations.unmatched_times,
      models: Object.fromEntries(Object.entries(result.models).map(([key, model]) => [key, {
        overall: model.score,
        provisional: model.provisional,
        temperature_n: model.t?.n || 0,
        precipitation_n: model.r?.n || 0,
        wind_n: model.w?.n || 0
      }]))
    }, null, 2));
  });
}

main().catch(error => {
  console.error(error.stack || error);
  process.exit(1);
});
