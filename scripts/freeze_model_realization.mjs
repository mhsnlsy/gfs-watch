#!/usr/bin/env node
"use strict";

import fs from "node:fs";
import path from "node:path";

const BASE = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev";
const OUT = path.join(process.cwd(), "site", "data", "model-realization-snapshot.json");

async function getJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": "istanbulunhavasi-model-realization/1.0" } });
  if (!response.ok) throw new Error(url + " -> HTTP " + response.status);
  return response.json();
}

function latestRun(doc, kind) {
  let runs = [];
  if (kind === "gfs") runs = doc.comparison_runs || doc.runs || [];
  if (kind === "ecmwf") runs = doc.runs || [];
  if (kind === "aifs" || kind === "aigfs") runs = doc.models?.[kind]?.runs || [];
  return [...runs].filter(x => x && x.run_id_utc).sort((a, b) =>
    Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))[0] || null;
}

async function main() {
  if (fs.existsSync(OUT) && process.env.ALLOW_REFREEZE !== "1") {
    throw new Error("A frozen model snapshot already exists. Refusing to replace the competition baseline.");
  }
  const [gfs, ecmwf, ai] = await Promise.all([
    getJson(BASE + "/gfs/comparison?freeze=" + Date.now()),
    getJson(BASE + "/api/ecmwf/comparison?freeze=" + Date.now()),
    getJson(BASE + "/ai/verification?runs=4&table=0&freeze=" + Date.now())
  ]);

  const models = {};
  for (const [name, doc] of [["gfs", gfs], ["ecmwf", ecmwf], ["aifs", ai], ["aigfs", ai]]) {
    const run = latestRun(doc, name);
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

  const snapshot = {
    schema: "istanbul-model-realization.v1",
    frozen_at_utc: new Date().toISOString(),
    started_at_utc: "2026-12-02T12:00:00Z",
    started_at_istanbul: "2026-12-02T15:00:00+03:00",
    score_valid_from_utc: "2026-12-02T12:00:00Z",
    valid_until_utc: "2026-12-10T20:59:59Z",
    start_rule: "Only forecast valid times strictly after 2026-12-02 15:00 Europe/Istanbul are scored.",
    station: { id: "eyupsultan", name: "Eyüpsultan MGM 18101" },
    scoring: {
      temperature: "100 - 25 × MAE(°C), 0–100",
      precipitation: "50% yağış var/yok isabeti + 50% miktar puanı; miktar puanı 100 - 20 × MAE(mm)",
      wind: "50% hız puanı + 50% yön puanı; hız 100 - 10 × MAE(km/sa), yön 100 - 2 × MAE(°)",
      overall: "Sıcaklık, yağış ve rüzgâr puanlarının eşit ortalaması"
    },
    models
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n");
  console.log(JSON.stringify({
    frozen_at_utc: snapshot.frozen_at_utc,
    models: Object.fromEntries(Object.entries(models).map(([k, v]) => [k, {
      run_id_utc: v.run_id_utc,
      points: v.forecast_6_hourly.length
    }]))
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error);
  process.exit(1);
});
