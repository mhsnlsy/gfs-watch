#!/usr/bin/env node
"use strict";

// Freezes the four models (GFS, ECMWF IFS, ECMWF AIFS, NCEP AIGFS) for one
// further realization contest, e.g. CONTEST_ID=2026-12-08, from Open-Meteo.
// All four publish 360-hour forecasts there, so the whole contest can be scored.
// The first contest (data/model-realization-*.json without an id) is untouched.
//
//   CONTEST_ID=2026-12-08 node scripts/freeze_model_realization_contest.mjs
//
// Each model run is identified by Open-Meteo's own metadata
// (last_run_initialisation_time). Nothing is written unless every model returned
// a full surface forecast, the run time was read, and the run did not change
// while downloading. An existing frozen snapshot is never replaced.

import fs from "node:fs";
import path from "node:path";

const API = process.env.OPEN_METEO_BASE || "https://api.open-meteo.com";
const CONTEST_ID = process.env.CONTEST_ID || process.argv[2] || "";
const CONTEST_DAYS = Number(process.env.CONTEST_DAYS || 15);
const MIN_COVERAGE_HOURS = Number(process.env.MIN_COVERAGE_HOURS || 300);
const RETRY_WAIT_MS = Number(process.env.RETRY_WAIT_MS || 20000);
const WORKER_BASE = process.env.WORKER_BASE || "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const POINT = { name: "Istanbul", latitude: 41.09068801924453, longitude: 28.94343618192323 };
const DATA_DIR = path.join(process.cwd(), "site", "data");
const SNAPSHOT_OUT = path.join(DATA_DIR, `model-realization-${CONTEST_ID}-snapshot.json`);
const UPPER_OUT = path.join(DATA_DIR, `model-realization-${CONTEST_ID}-upper.json`);
const HOUR_MS = 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * HOUR_MS;
const TR_MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

// Open-Meteo model parameter names are tried in order; the first one that returns
// a forecast is used. `meta` lists the metadata directory names to try.
const MODEL_SOURCES = {
  gfs: { label: "GFS", params: ["gfs025", "gfs_global", "gfs_seamless"], meta: ["ncep_gfs025", "ncep_gfs013"] },
  ecmwf: { label: "ECMWF IFS", params: ["ecmwf_ifs025"], meta: ["ecmwf_ifs025"] },
  aifs: { label: "ECMWF AIFS", params: ["ecmwf_aifs025_single", "ecmwf_aifs025"], meta: ["ecmwf_aifs025_single", "ecmwf_aifs025"] },
  aigfs: { label: "NCEP AIGFS", params: ["ncep_aigfs025", "aigfs025"], meta: ["ncep_aigfs025", "aigfs025"] }
};
const HOURLY = [
  "temperature_2m", "precipitation", "wind_speed_10m", "wind_direction_10m",
  "temperature_850hPa", "temperature_500hPa", "wind_speed_850hPa", "wind_direction_850hPa"
];

async function getJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": "istanbulunhavasi-model-realization/2.0" } });
  if (!response.ok) throw new Error(url + " -> HTTP " + response.status);
  return response.json();
}

function localDate(time) {
  const d = new Date(time + 3 * HOUR_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}

function istanbulText(time) {
  const d = new Date(time + 3 * HOUR_MS);
  const pad = n => String(n).padStart(2, "0");
  return d.getUTCDate() + " " + TR_MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear() +
    " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

function istanbulIso(time) {
  return new Date(time + 3 * HOUR_MS).toISOString().replace("Z", "").replace(/\.\d+$/, "") + "+03:00";
}

// Open-Meteo's model run: init time of the newest run (unix seconds in meta.json).
async function readRun(model) {
  const errors = [];
  for (const dir of MODEL_SOURCES[model].meta) {
    try {
      const meta = await getJson(`${API}/data/${dir}/static/meta.json`);
      const init = Number(meta.last_run_initialisation_time);
      if (!Number.isFinite(init) || init <= 0) throw new Error("last_run_initialisation_time yok");
      const stamp = value => Number.isFinite(Number(value)) && Number(value) > 0
        ? new Date(Number(value) * 1000).toISOString() : null;
      return {
        dir,
        run_id_utc: new Date(init * 1000).toISOString(),
        available_at_utc: stamp(meta.last_run_availability_time),
        modified_at_utc: stamp(meta.last_run_modification_time)
      };
    } catch (error) {
      errors.push(dir + ": " + error.message);
    }
  }
  throw new Error(model + " için Open-Meteo çalışma zamanı (meta.json) okunamadı: " + errors.join(" | "));
}

async function readForecast(model) {
  // Every candidate name is checked for real data; a name that answers but holds
  // (almost) only nulls is skipped, and the findings are listed if none works.
  const errors = [];
  for (const param of MODEL_SOURCES[model].params) {
    const url = `${API}/v1/forecast?latitude=${POINT.latitude}&longitude=${POINT.longitude}` +
      `&hourly=${HOURLY.join(",")}&models=${param}&wind_speed_unit=kmh&timezone=GMT&forecast_days=16`;
    try {
      const doc = await getJson(url);
      const hourly = doc.hourly;
      if (!hourly?.time?.length) throw new Error("hourly yok (anahtarlar: " + Object.keys(doc).join(",") + ")");
      // One model: plain names. Tolerate a "_<model>" suffix the API may add.
      const pick = name => hourly[name] || hourly[name + "_" + param] || hourly[name + "_" + param.replace(/^ncep_/, "")] || null;
      const temperature = pick("temperature_2m");
      if (!Array.isArray(temperature)) throw new Error("temperature_2m yok (anahtarlar: " + Object.keys(hourly).join(",") + ")");
      const filled = temperature.filter(v => v !== null && v !== undefined).length;
      if (filled < MIN_COVERAGE_HOURS - 24) {
        throw new Error("temperature_2m dolu değer " + filled + "/" + temperature.length + " (anahtarlar: " + Object.keys(hourly).join(",") + ")");
      }
      const normalized = { ...doc, hourly: { time: hourly.time } };
      for (const name of HOURLY) normalized.hourly[name] = pick(name) || [];
      return { param, doc: normalized };
    } catch (error) {
      errors.push(param + ": " + error.message);
    }
  }
  throw new Error(model + " için Open-Meteo tahmini alınamadı: " + errors.join(" | "));
}

function build(model, run, forecast) {
  const { hourly } = forecast.doc;
  const at = new Map(hourly.time.map((t, i) => [Date.parse(t + "Z"), i]));
  const value = (name, time) => {
    const index = at.get(time);
    const v = index === undefined ? null : hourly[name]?.[index];
    return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  const initTime = Date.parse(run.run_id_utc);
  const times = [...at.keys()].sort((a, b) => a - b);
  const withTemperature = times.filter(time => value("temperature_2m", time) !== null);
  const coverageHours = withTemperature.length ? (withTemperature.at(-1) - initTime) / HOUR_MS : 0;
  if (!(coverageHours >= MIN_COVERAGE_HOURS)) {
    throw new Error(model + ": tahmin yalnızca " + Math.round(coverageHours) + " saat ileri gidiyor (en az " + MIN_COVERAGE_HOURS + " bekleniyor)");
  }

  const surface = [];
  const upper = [];
  for (const time of times) {
    if (time < initTime || time % SIX_HOURS_MS !== 0) continue;
    const temperature = value("temperature_2m", time);
    const windSpeed = value("wind_speed_10m", time);
    if (temperature === null || windSpeed === null) continue;
    // 6-hour total ending at the valid time, from the six hourly values.
    const hourlyRain = Array.from({ length: 6 }, (_, i) => value("precipitation", time - i * HOUR_MS));
    const rain = hourlyRain.includes(null) ? null : hourlyRain.reduce((a, b) => a + b, 0);
    const iso = new Date(time).toISOString();
    surface.push({
      forecast_hour: (time - initTime) / HOUR_MS,
      valid_time_utc: iso,
      valid_time_istanbul: istanbulIso(time),
      temperature_2m_c: temperature,
      wind_speed_10m_kmh: windSpeed,
      wind_direction_10m_deg: value("wind_direction_10m", time),
      precipitation_6h_mm: rain === null ? null : Math.round(rain * 100) / 100,
      precipitation_interval_hours: 6
    });
    upper.push({
      valid_time_utc: iso,
      temperature_850hpa_c: value("temperature_850hPa", time),
      temperature_500hpa_c: value("temperature_500hPa", time),
      wind_speed_850hpa_kmh: value("wind_speed_850hPa", time),
      wind_direction_850hpa_deg: value("wind_direction_850hPa", time)
    });
  }
  if (!surface.length) throw new Error(model + ": 6 saatlik tahmin noktası çıkmadı");
  const hasUpper = upper.some(p => p.temperature_850hpa_c !== null && p.temperature_500hpa_c !== null) &&
    upper.some(p => p.wind_speed_850hpa_kmh !== null);
  return {
    snapshot: {
      model,
      source: "open-meteo",
      open_meteo_model: forecast.param,
      run_id_utc: run.run_id_utc,
      published_at_utc: run.available_at_utc || run.modified_at_utc,
      location: {
        name: POINT.name, latitude: POINT.latitude, longitude: POINT.longitude,
        nearest_grid_latitude: forecast.doc.latitude ?? null, nearest_grid_longitude: forecast.doc.longitude ?? null
      },
      coverage_hours: coverageHours,
      forecast_6_hourly: surface
    },
    upper: hasUpper ? { run_id_utc: run.run_id_utc, points: upper } : null
  };
}

// Fallback for a model whose 850/500 hPa values Open-Meteo does not return: the
// site's own AI verification feed, accepted only for the SAME model run.
async function workerUpper(model, runId) {
  if (model !== "aifs" && model !== "aigfs") return null;
  try {
    const doc = await getJson(WORKER_BASE + "/ai/verification?freeze=" + Date.now());
    const run = (doc.models?.[model]?.runs || []).find(item => Date.parse(item.run_id_utc) === Date.parse(runId));
    if (!run) throw new Error("aynı run (" + runId + ") yok");
    const rows = new Map((run.forecast_3_hourly || []).map(p => [Date.parse(p.valid_time_utc), p]));
    const points = (run.radiosonde_forecast_6_hourly || []).map(p => {
      const row = rows.get(Date.parse(p.valid_time_utc));
      return {
        valid_time_utc: new Date(Date.parse(p.valid_time_utc)).toISOString(),
        temperature_850hpa_c: p.temperature_850hpa_c ?? null,
        temperature_500hpa_c: p.temperature_500hpa_c ?? null,
        wind_speed_850hpa_kmh: row?.wind_speed_850hpa_kmh ?? null,
        wind_direction_850hpa_deg: row?.wind_direction_850hpa_deg ?? null
      };
    });
    const ok = points.some(p => p.temperature_850hpa_c !== null && p.temperature_500hpa_c !== null) &&
      points.some(p => p.wind_speed_850hpa_kmh !== null);
    if (!ok) throw new Error("850/500 hPa değerleri boş");
    return { run_id_utc: new Date(Date.parse(runId)).toISOString(), source: "istanbul-gfs-worker", points };
  } catch (error) {
    console.warn(model + ": 850/500 hPa yedek kaynağı (site servisi) kullanılamadı: " + error.message);
    return null;
  }
}

async function captureModel(model) {
  // The run must be the same before and after the download, or it is retried.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = await readRun(model);
    const forecast = await readForecast(model);
    const after = await readRun(model);
    if (before.run_id_utc === after.run_id_utc) {
      const built = build(model, after, forecast);
      if (!built.upper) {
        console.warn(model + ": Open-Meteo 850/500 hPa değerlerini döndürmedi; aynı run için site servisi deneniyor");
        built.upper = await workerUpper(model, after.run_id_utc);
      } else {
        built.upper.source = "open-meteo";
      }
      return built;
    }
    console.warn(model + ": indirme sırasında çalışma değişti, yeniden deneniyor (" + attempt + "/3)");
    await new Promise(resolve => setTimeout(resolve, RETRY_WAIT_MS));
  }
  throw new Error(model + ": çalışma zamanı sürekli değişiyor, dondurma yapılmadı");
}

async function main() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(CONTEST_ID)) {
    throw new Error("CONTEST_ID gerekli (YYYY-AA-GG), gelen: '" + CONTEST_ID + "'");
  }
  if (!(CONTEST_DAYS >= 1 && CONTEST_DAYS <= 20)) throw new Error("CONTEST_DAYS 1-20 olmalı.");
  if (fs.existsSync(SNAPSHOT_OUT) && process.env.ALLOW_REFREEZE !== "1") {
    throw new Error("Bu yarışma için dondurulmuş snapshot zaten var. Taban çizgisi değiştirilmiyor: " + SNAPSHOT_OUT);
  }

  const captured = {};
  for (const model of Object.keys(MODEL_SOURCES)) captured[model] = await captureModel(model);

  const upperLost = Object.keys(captured).filter(model => !captured[model].upper);
  if (upperLost.length && process.env.ALLOW_MISSING_UPPER !== "1") {
    throw new Error("850/500 hPa sıcaklık ve rüzgâr verisi alınamayan model(ler): " + upperLost.join(", ") +
      ". Dört modelin de bu verisi olmadan dondurma yapılmadı (ALLOW_MISSING_UPPER=1 ile geçilebilir).");
  }

  const frozenAt = Date.now();
  const startedAt = Math.floor(frozenAt / HOUR_MS) * HOUR_MS;
  const day = localDate(startedAt);
  const validUntil = Date.UTC(day.y, day.m, day.d + CONTEST_DAYS, 20, 59, 59);
  const startText = istanbulText(startedAt);
  const upperMissing = Object.keys(captured).filter(model => !captured[model].upper);

  const snapshot = {
    schema: "istanbul-model-realization.v1",
    contest_id: CONTEST_ID,
    data_source: "open-meteo",
    frozen_at_utc: new Date(frozenAt).toISOString(),
    started_at_utc: new Date(startedAt).toISOString(),
    started_at_istanbul: istanbulIso(startedAt),
    score_valid_from_utc: new Date(startedAt).toISOString(),
    valid_until_utc: new Date(validUntil).toISOString(),
    start_rule: "Only forecast valid times strictly after " + startText + " Europe/Istanbul are scored.",
    start_description: "Yarışma başlangıcı " + startText + " TSİ. Başlangıç saati ve öncesine ait geçerli zamanlar puan dışıdır.",
    station: { id: "eyupsultan", name: "Eyüpsultan MGM 18101" },
    scoring: {
      note: "Puanlama, ilk yarışmayla aynıdır (scripts/model_realization_score_core.mjs).",
      temperature: "100 - 25 × MAE(°C), 0–100",
      precipitation: "50% yağış var/yok isabeti + 50% miktar puanı; miktar puanı 100 - 20 × MAE(mm)",
      wind: "50% hız puanı + 50% yön puanı; hız 100 - 10 × MAE(km/sa), yön 100 - 2 × MAE(°)",
      precipitation_6h: "Open-Meteo saatlik yağışlarının 6 saatlik toplamı (geçerlilik saatinde biten pencere)."
    },
    upper_air_missing_models: upperMissing,
    models: Object.fromEntries(Object.entries(captured).map(([model, item]) => [model, item.snapshot]))
  };
  const upper = {
    captured_at_utc: new Date(frozenAt).toISOString(),
    wind_captured_at_utc: new Date(frozenAt).toISOString(),
    source: "open-meteo",
    models: Object.fromEntries(Object.entries(captured).filter(([, item]) => item.upper).map(([model, item]) => [model, item.upper]))
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(UPPER_OUT, JSON.stringify(upper, null, 1) + "\n");
  fs.writeFileSync(SNAPSHOT_OUT, JSON.stringify(snapshot, null, 2) + "\n");

  const lines = Object.entries(captured).map(([model, item]) => {
    const s = item.snapshot;
    return `${MODEL_SOURCES[model].label.padEnd(11)} çıktı zamanı (run): ${istanbulText(Date.parse(s.run_id_utc))} TSİ = ${s.run_id_utc} · ` +
      `Open-Meteo: ${s.open_meteo_model} · ufuk: ${Math.round(s.coverage_hours)} saat · ` +
      `yayın: ${s.published_at_utc || "bilinmiyor"} · 850/500 hPa: ${item.upper ? "var (" + item.upper.source + ")" : "YOK"}`;
  });
  console.log("DONDURULAN MODEL ÇIKTILARI\n" + lines.join("\n"));
  if (upperMissing.length) {
    console.warn("UYARI: 850/500 hPa verisi olmayan model(ler): " + upperMissing.join(", ") +
      " — bu bileşenler puandan çıkar, kalan ağırlıklar oranlanır.");
  }
  console.log(JSON.stringify({
    contest_id: CONTEST_ID, frozen_at_utc: snapshot.frozen_at_utc,
    started_at_utc: snapshot.started_at_utc, valid_until_utc: snapshot.valid_until_utc
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error);
  process.exit(1);
});
