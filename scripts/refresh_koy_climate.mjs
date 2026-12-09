import fs from "node:fs";
import path from "node:path";
import {
  MODELS,
  LOCATIONS,
  istanbulParts,
  dateKey,
  downloadHistoricalMonth,
  buildPayload,
} from "../shared/koy-climate-core.js";
import { applyKoyCoordinates } from "../shared/koy-config.js";

// GitHub Actions fallback for the Cloudflare nightly path. Publish six independent rows.
function sqlLiteral(value) {
  return "'" + String(value ?? "").replaceAll("'", "''") + "'";
}
function cacheKey(locationKey, model, periodDate) {
  return locationKey === "koy"
    ? model + ":" + periodDate
    : locationKey + ":" + model + ":" + periodDate;
}

async function main() {
  // Köy koordinatı depoda tutulmaz: GitHub secret'ları KOY_LATITUDE / KOY_LONGITUDE.
  if (!applyKoyCoordinates(process.env, LOCATIONS.koy)) {
    throw new Error("KOY_LATITUDE / KOY_LONGITUDE secret'ları tanımlı değil; Köy klimatoloji yenilemesi yapılamaz.");
  }
  const parts = istanbulParts();
  const periodDate = dateKey(parts);
  console.log("Multi-location climate refresh: " + periodDate);
  const payloads = [];
  const novemberColdRecords = [];

  for (const [locationKey, location] of Object.entries(LOCATIONS)) {
    for (const model of Object.keys(MODELS)) {
      const downloaded = await downloadHistoricalMonth(model, parts.month, parts.year, location);
      const payload = buildPayload(model, parts, downloaded, "github-actions", location);
      payloads.push({ locationKey, payload });
      const novemberRows = locationKey === "istanbul" && parts.month === 11
        ? downloaded.rows.filter(row => row.month === 11 && Number.isFinite(row.min))
        : [];
      novemberColdRecords.push(...novemberRows.map(row => ({
        model,
        source: MODELS[model].label,
        date: row.date,
        year: row.year,
        month: row.month,
        day: row.day,
        min_c: row.min,
        resolution: MODELS[model].resolution,
        latitude: location.latitude,
        longitude: location.longitude,
      })));
      const novemberMinimum = novemberRows.length
        ? novemberRows.reduce((best, row) => !best || row.min < best.min ? row : best, null)
        : null;
      console.log(JSON.stringify({
        location_key: locationKey,
        location: location.name,
        coordinates: [location.latitude, location.longitude],
        model,
        period_date: payload.period_date,
        history_years: [payload.historical_start_year, payload.historical_end_year],
        historical_year_count: payload.historical_year_count,
        historical_same_day_samples: payload.historical_day_sample_count,
        archive_rows_downloaded: payload.archive_row_count,
        same_day_history_rows: payload.same_day_history.length,
        precipitation_supported: payload.supported.precipitation,
        wind_supported: payload.supported.wind,
        precipitation_normal_to_date_mm: payload.precipitation_normal_to_date.normal_mm,
        ...(novemberMinimum ? {
          november_absolute_minimum_2m_c: novemberMinimum.min,
          november_absolute_minimum_date: novemberMinimum.date,
          november_absolute_minimum_year: novemberMinimum.year,
          november_minimum_daily_samples: downloaded.rows.filter(row => row.month === 11 && Number.isFinite(row.min)).length,
        } : {}),
      }));
    }
  }

  const coldestFive = novemberColdRecords
    .sort((a, b) => a.min_c - b.min_c || a.date.localeCompare(b.date))
    .slice(0, 5);
  console.log(JSON.stringify({
    schema: "november-coldest-five.v1",
    report: "istanbul-eyupsultan-november-coldest-five",
    metric: "daily minimum 2 m air temperature",
    location: "İstanbul / Eyüpsultan",
    coordinates: [LOCATIONS.istanbul.latitude, LOCATIONS.istanbul.longitude],
    sorted_across_models: true,
    record_count: novemberColdRecords.length,
    coldest_five: coldestFive,
  }));

  const expectedCount = Object.keys(LOCATIONS).length * Object.keys(MODELS).length;
  const keys = payloads.map(item => cacheKey(item.locationKey, item.payload.model, periodDate));
  if (payloads.length !== expectedCount || new Set(keys).size !== expectedCount) {
    throw new Error("Refusing to publish: expected " + expectedCount + " independent cache rows");
  }

  const values = payloads.map(({ locationKey, payload }) => "(" + [
    cacheKey(locationKey, payload.model, periodDate),
    payload.model,
    periodDate,
    JSON.stringify(payload),
    payload.updated_at_utc,
  ].map(sqlLiteral).join(", ") + ")");

  const sql = [
    "INSERT INTO climate_cache (cache_key, model, period_date, payload_json, updated_at_utc)",
    "VALUES",
    values.join(",\n"),
    "ON CONFLICT(cache_key) DO UPDATE SET",
    "model=excluded.model,",
    "period_date=excluded.period_date,",
    "payload_json=excluded.payload_json,",
    "updated_at_utc=excluded.updated_at_utc;",
  ].join("\n");

  const statementBytes = Buffer.byteLength(sql, "utf8");
  console.log("Six-row D1 statement size: " + statementBytes + " bytes");
  if (statementBytes > 90000) {
    throw new Error("Refusing to publish: D1 statement is " + statementBytes + " bytes (limit ~100000)");
  }

  const output = path.join(process.cwd(), "koy-climate-refresh.sql");
  fs.writeFileSync(output, sql + "\n");
  console.log("Wrote one atomic six-row D1 upsert: " + output);
}

main().catch(error => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
