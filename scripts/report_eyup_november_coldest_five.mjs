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

const coldestFive = records
  .sort((a, b) => a.min_c - b.min_c || a.date.localeCompare(b.date) || a.model.localeCompare(b.model))
  .slice(0, 5);

const report = {
  title: "Eyüpsultan · Kasım aylarının en soğuk 5 günlük minimumu",
  metric: "daily minimum 2 m air temperature",
  location: location.name,
  coordinates: [location.latitude, location.longitude],
  month: "November",
  current_year: currentYear,
  records_compared: records.length,
  coldest_five: coldestFive,
  generated_at_utc: new Date().toISOString(),
};
fs.writeFileSync("eyup-november-coldest-five.json", JSON.stringify(report, null, 2) + "\n");
const lines = [
  "# Eyüpsultan — Kasım en soğuk 5 kayıt",
  "",
  "Ölçüt: günlük 2 m minimum hava sıcaklığı. Kaynak: Open-Meteo Historical Weather Archive API; CERRA, ERA5 ve ERA5-Land. Konum: 41.090884°N, 28.943407°E.",
  "",
  "| Sıra | Tarih | Minimum | Kaynak | Çözünürlük |",
  "|---:|---|---:|---|---:|",
  ...coldestFive.map((r, i) => `| ${i + 1} | ${r.date} | ${r.min_c.toFixed(1)} °C | ${r.source} | ${r.resolution} |`),
  "",
  `Karşılaştırılan günlük model kayıtları: ${records.length}.`,
];
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
console.log(JSON.stringify(report));
