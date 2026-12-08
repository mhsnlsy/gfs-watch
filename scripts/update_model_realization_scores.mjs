import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { calculateModelRealization } from "./model_realization_score_core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// CONTEST_ID selects a later contest (e.g. 2026-12-08); unset = the first contest.
const CONTEST_ID = process.env.CONTEST_ID || "";
const dataName = kind => CONTEST_ID ? `model-realization-${CONTEST_ID}-${kind}.json` : `model-realization-${kind}.json`;
const SNAPSHOT_PATH = path.join(ROOT, "site", "data", dataName("snapshot"));
const OUTPUT_PATH = path.join(ROOT, "site", "data", dataName("scores"));
const STATION_URL = process.env.STATION_HISTORY_URL ||
  "https://istanbulunhavasi.com/api/history/eyupsultan";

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

  // A finished contest is never recalculated.
  if (fs.existsSync(OUTPUT_PATH) && JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8")).final === true) {
    console.log("Yarışma tamamlandı; final puanlar korunuyor.");
    return Promise.resolve();
  }
  // Always reach back to the contest start so early matches never drop out.
  const url = new URL(STATION_URL);
  url.searchParams.set("hours", String(Math.ceil((Date.now() - Date.parse(snapshot.started_at_utc)) / 3600000) + 2));

  return fetchJsonWithRetry(url.href).then(history => {
    if (history.ok === false) throw new Error(history.error || "Eyüpsultan ölçüm servisi hata döndürdü.");
    if (history.station_key !== "eyupsultan") {
      throw new Error("Yanlış istasyon verisi: beklenen eyupsultan, gelen " + String(history.station_key));
    }
    if (!Array.isArray(history.samples) || history.samples.length < 10) {
      throw new Error("Eyüpsultan ölçüm arşivi eksik veya boş; mevcut sağlam puan dosyası korunuyor.");
    }
    const stationIds = [...new Set(history.samples.map(sample => String(sample.station_id || "")).filter(Boolean))];
    if (!stationIds.length || stationIds.some(id => id !== "18101")) {
      throw new Error("Ölçüm arşivinin istasyon kimliği 18101 değil: " + stationIds.join(","));
    }

    const now = Date.now();
    const readData = name => {
      const file = path.join(ROOT, "site", "data", name);
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    };
    const result = calculateModelRealization(snapshot, history.samples, now,
      readData("radiosonde-observations.json")?.soundings || [], readData(dataName("upper")));
    result.station.updated_at_utc = history.updated_at_utc || null;
    result.station.latest_observation_utc = history.samples
      .map(sample => sample.observed_at_utc || sample.source_observed_at_utc || "")
      .filter(Boolean)
      .sort()
      .at(-1) || null;

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2) + "\n");

    const matchedCounts = result.observations.matched_times_by_model;
    const everyModelMatched = Object.values(matchedCounts).every(count => count > 0);
    if (!everyModelMatched) {
      throw new Error("Dört modelin her biri için henüz geçerli istasyon eşleşmesi yok; son sağlam puan dosyası korunuyor. " +
        JSON.stringify(matchedCounts));
    }
    const missingCoreMetrics = Object.entries(result.models)
      .filter(([, model]) => !model.t?.n || !model.w?.n)
      .map(([key]) => key);
    if (missingCoreMetrics.length) {
      throw new Error("Sıcaklık veya rüzgâr ölçüm eşleşmesi olmayan modeller: " +
        missingCoreMetrics.join(",") + "; son sağlam puan dosyası korunuyor.");
    }

    console.log(JSON.stringify({
      updated_at_utc: result.updated_at_utc,
      station_samples: result.observations.fetched_samples,
      unique_observation_times: result.observations.unique_observation_times,
      forecast_times_by_model: result.observations.forecast_times_by_model,
      matched_times_by_model: matchedCounts,
      unmatched_times_by_model: result.observations.unmatched_times_by_model,
      maximum_observation_offset_minutes: result.observations.maximum_observation_offset_minutes,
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
