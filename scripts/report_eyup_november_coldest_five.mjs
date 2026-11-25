import fs from "node:fs";
import {
  MODELS,
  LOCATIONS,
  istanbulParts,
  downloadHistoricalMonth,
} from "../shared/koy-climate-core.js";

const location = LOCATIONS.istanbul;
const currentYear = istanbulParts().year;
const month = 11;
const records = [];

for (const model of Object.keys(MODELS)) {
  const downloaded = await downloadHistoricalMonth(model, month, currentYear, location);
  for (const row of downloaded.rows) {
    if (row.month !== month || !Number.isFinite(row.min)) continue;
    records.push({
      date: row.date,
      year: row.year,
      source: MODELS[model].label,
      model,
      resolution: MODELS[model].resolution,
      min_c: row.min,
      latitude: location.latitude,
      longitude: location.longitude,
      model_start_year: MODELS[model].startYear,
      model_end_year: downloaded.endYear,
    });
  }
  console.log(JSON.stringify({
    event: "model_archive_loaded",
    location: location.name,
    source: MODELS[model].label,
    first_year: downloaded.rows[0]?.year,
    last_year: downloaded.endYear,
    days: downloaded.rows.length,
    model_min_c: Math.min(...downloaded.rows.map(row => row.min).filter(Number.isFinite)),
  }));
}

// Rank distinct calendar days. If multiple reanalyses cover the same date,
// retain the coldest of those daily minima and disclose which model supplied it.
const byDate = new Map();
for (const record of records) {
  const day = byDate.get(record.date) || [];
  day.push(record);
  byDate.set(record.date, day);
}
const distinctDays = [...byDate.entries()].map(([date, models]) => {
  const rankedModels = [...models].sort((a, b) => a.min_c - b.min_c);
  return {
    date,
    year: Number(date.slice(0, 4)),
    min_c: rankedModels[0].min_c,
    source: rankedModels[0].source,
    model: rankedModels[0].model,
    resolution: rankedModels[0].resolution,
    model_start_year: rankedModels[0].model_start_year,
    model_end_year: rankedModels[0].model_end_year,
    model_values: models
      .sort((a, b) => a.source.localeCompare(b.source))
      .map(({ source, min_c, resolution }) => ({ source, min_c, resolution })),
  };
}).sort((a, b) => a.min_c - b.min_c || a.date.localeCompare(b.date));

const coldestTen = distinctDays.slice(0, 10);
const report = {
  schema: "eyupsultan-november-coldest-ten.v1",
  title: "Eyüpsultan · Kasım aylarının en soğuk 10 ayrı günü",
  metric: "daily minimum 2 m air temperature",
  ranking_rule: "distinct dates; for each date, use the lowest daily minimum among the reanalysis datasets that cover that date",
  location: location.name,
  coordinates: [location.latitude, location.longitude],
  month: "November",
  current_year: currentYear,
  model_records_compared: records.length,
  distinct_dates_compared: distinctDays.length,
  model_coverage: Object.values(MODELS).map(model => ({
    source: model.label,
    start_year: model.startYear,
    end_year: records.filter(row => row.model === Object.keys(MODELS).find(key => MODELS[key] === model))
      .reduce((max, row) => Math.max(max, row.year), 0),
    resolution: model.resolution,
  })),
  coldest_ten: coldestTen,
  generated_at_utc: new Date().toISOString(),
};
fs.writeFileSync("eyup-november-coldest-ten.json", JSON.stringify(report, null, 2) + "\n");
const lines = [
  "# Eyüpsultan — Kasım aylarının en soğuk 10 ayrı günü",
  "",
  "Ölçüt: günlük 2 m minimum hava sıcaklığı. Kaynak: Open-Meteo Historical Weather Archive API; CERRA, ERA5 ve ERA5-Land. Konum: 41.090884°N, 28.943407°E.",
  "Sıralama: her tarih bir kez sayılır; o tarihte mevcut modeller içindeki en düşük değer ve onu veren model kullanılır.",
  "",
  "| Sıra | Tarih | Minimum | Kaynak | Çözünürlük |",
  "|---:|---|---:|---|---:|",
  ...coldestTen.map((r, i) => `| ${i + 1} | ${r.date} | ${r.min_c.toFixed(1)} °C | ${r.source} | ${r.resolution} |`),
  "",
  `Karşılaştırılan model-gün kayıtları: ${records.length}; ayrı kasım tarihleri: ${distinctDays.length}.`,
];
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
console.log(JSON.stringify(report));
