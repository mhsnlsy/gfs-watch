#!/usr/bin/env node
"use strict";

// Freezes the four model outputs (and the AIFS/AIGFS upper-air values of the
// SAME runs) for one further realization contest, e.g. CONTEST_ID=2026-12-08.
// The first contest (data/model-realization-*.json without an id) is untouched.
//
//   CONTEST_ID=2026-12-08 node scripts/freeze_model_realization_contest.mjs
//
// Nothing is written unless every model and every upper-air value was captured,
// and an existing frozen snapshot is never replaced.

import fs from "node:fs";
import path from "node:path";

const BASE = process.env.WORKER_BASE || "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const CONTEST_ID = process.env.CONTEST_ID || process.argv[2] || "";
const CONTEST_DAYS = Number(process.env.CONTEST_DAYS || 15);
const DATA_DIR = path.join(process.cwd(), "site", "data");
const SNAPSHOT_OUT = path.join(DATA_DIR, `model-realization-${CONTEST_ID}-snapshot.json`);
const UPPER_OUT = path.join(DATA_DIR, `model-realization-${CONTEST_ID}-upper.json`);
const HOUR_MS = 60 * 60 * 1000;
const TR_MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

async function getJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": "istanbulunhavasi-model-realization/1.0" } });
  if (!response.ok) throw new Error(url + " -> HTTP " + response.status);
  return response.json();
}

function sortedRuns(doc, kind) {
  let runs = [];
  if (kind === "gfs") runs = doc.comparison_runs || doc.runs || [];
  if (kind === "ecmwf") runs = doc.runs || [];
  if (kind === "aifs" || kind === "aigfs") runs = doc.models?.[kind]?.runs || [];
  return [...runs].filter(x => x && x.run_id_utc).sort((a, b) =>
    Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc));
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
  const d = new Date(time + 3 * HOUR_MS);
  return d.toISOString().replace("Z", "").replace(/\.\d+$/, "") + "+03:00";
}

async function main() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(CONTEST_ID)) {
    throw new Error("CONTEST_ID gerekli (YYYY-AA-GG), gelen: '" + CONTEST_ID + "'");
  }
  if (!(CONTEST_DAYS >= 1 && CONTEST_DAYS <= 20)) throw new Error("CONTEST_DAYS 1-20 olmalı.");
  if (fs.existsSync(SNAPSHOT_OUT) && process.env.ALLOW_REFREEZE !== "1") {
    throw new Error("Bu yarışma için dondurulmuş snapshot zaten var. Taban çizgisi değiştirilmiyor: " + SNAPSHOT_OUT);
  }

  const stamp = Date.now();
  const [gfs, ecmwf, ai, aiFull] = await Promise.all([
    getJson(BASE + "/gfs/comparison?freeze=" + stamp),
    getJson(BASE + "/api/ecmwf/comparison?freeze=" + stamp),
    getJson(BASE + "/ai/verification?runs=4&table=0&freeze=" + stamp),
    getJson(BASE + "/ai/verification?freeze=" + stamp)
  ]);

  const models = {};
  for (const [name, doc] of [["gfs", gfs], ["ecmwf", ecmwf], ["aifs", ai], ["aigfs", ai]]) {
    const run = sortedRuns(doc, name)[0] || null;
    if (!run) throw new Error("Latest " + name + " run bulunamadı");
    const points = Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : [];
    if (!points.length) throw new Error(name + " için forecast_6_hourly boş");
    models[name] = {
      model: name,
      run_id_utc: run.run_id_utc,
      published_at_utc: run.published_at_utc || run.updated_at_utc || null,
      location: run.location || null,
      forecast_6_hourly: points
    };
  }

  // Upper-air (850/500 hPa temperature, 850 hPa wind) of the very same AI runs.
  const upperModels = {};
  for (const key of ["aifs", "aigfs"]) {
    const wanted = Date.parse(models[key].run_id_utc);
    const run = (aiFull.models?.[key]?.runs || []).find(item => Date.parse(item.run_id_utc) === wanted);
    if (!run) throw new Error(key + ": dondurulan çalışma " + models[key].run_id_utc + " tam doğrulama verisinde yok");
    const points = (run.radiosonde_forecast_6_hourly || []).map(p => ({
      valid_time_utc: p.valid_time_utc,
      temperature_850hpa_c: p.temperature_850hpa_c ?? null,
      temperature_500hpa_c: p.temperature_500hpa_c ?? null
    }));
    if (!points.some(p => p.temperature_850hpa_c !== null && p.temperature_500hpa_c !== null)) {
      throw new Error(key + ": dondurulan çalışmada 850/500 hPa sıcaklık yok");
    }
    // 850 hPa wind lives in the 3-hour table rows of the same run.
    const rows = new Map((run.forecast_3_hourly || []).map(p => [Date.parse(p.valid_time_utc), p]));
    for (const point of points) {
      const row = rows.get(Date.parse(point.valid_time_utc));
      point.wind_speed_850hpa_kmh = row?.wind_speed_850hpa_kmh ?? null;
      point.wind_direction_850hpa_deg = row?.wind_direction_850hpa_deg ?? null;
    }
    if (!points.some(p => p.wind_speed_850hpa_kmh !== null)) throw new Error(key + ": dondurulan çalışmada 850 hPa rüzgâr yok");
    upperModels[key] = { run_id_utc: run.run_id_utc, points };
  }

  // Contest window: starts at the top of the hour of the freeze (only strictly
  // later valid times count) and runs CONTEST_DAYS local days after that day.
  const frozenAt = Date.now();
  const startedAt = Math.floor(frozenAt / HOUR_MS) * HOUR_MS;
  const day = localDate(startedAt);
  const validUntil = Date.UTC(day.y, day.m, day.d + CONTEST_DAYS, 20, 59, 59);
  const startText = istanbulText(startedAt);

  const snapshot = {
    schema: "istanbul-model-realization.v1",
    contest_id: CONTEST_ID,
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
      wind: "50% hız puanı + 50% yön puanı; hız 100 - 10 × MAE(km/sa), yön 100 - 2 × MAE(°)"
    },
    models
  };
  const upper = {
    captured_at_utc: new Date(frozenAt).toISOString(),
    wind_captured_at_utc: new Date(frozenAt).toISOString(),
    models: upperModels
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(UPPER_OUT, JSON.stringify(upper, null, 1) + "\n");
  fs.writeFileSync(SNAPSHOT_OUT, JSON.stringify(snapshot, null, 2) + "\n");
  console.log(JSON.stringify({
    contest_id: CONTEST_ID,
    frozen_at_utc: snapshot.frozen_at_utc,
    started_at_utc: snapshot.started_at_utc,
    valid_until_utc: snapshot.valid_until_utc,
    models: Object.fromEntries(Object.entries(models).map(([k, v]) => [k, {
      run_id_utc: v.run_id_utc,
      points: v.forecast_6_hourly.length,
      last_valid_time_utc: v.forecast_6_hourly.at(-1)?.valid_time_utc
    }]))
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error);
  process.exit(1);
});
