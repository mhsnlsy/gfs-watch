import assert from "node:assert/strict";
import { buildBalkonCurrent, buildBalkonHistory, BALKON_STATION_ID } from "../station-worker/src/balkon.js";

const feelsLike = (t, h, w) => (t === null ? null : Math.round((t - (w || 0) * 0.1) * 10) / 10);
const eyup = {
  station_id: "18101", station_name: "Eyüpsultan", observed_at_utc: "2026-12-07T06:20:00.000Z", status: "live",
  temperature_2m_c: 11.0, humidity_percent: 80, wind_speed_10m_kmh: 20, wind_direction_cardinal: "NE",
  pressure_hpa: 1012.3, precipitation_1h_mm: 0.4, wet_bulb_c: 9.1, feels_like_c: 8
};
const home = { configured: true, has_data: true, status: "live", observed_at_utc: "2026-12-07T06:13:59.000Z",
  fetched_at_utc: "2026-12-07T06:27:35.000Z", age_minutes: 12, temperature_c: 24.5, humidity_percent: 41, wet_bulb_c: 16.1, battery_percent: null };

// Sıcaklık/nem/yaş termometre/hissedilen sensörden; rüzgâr, basınç, yağış Eyüpsultan'dan.
const cur = buildBalkonCurrent(eyup, home, { feelsLike, feelsRange: { min: 20, max: 25 } });
assert.equal(cur.station_id, BALKON_STATION_ID);
assert.equal(cur.station_name, "Balkon");
assert.equal(cur.temperature_2m_c, 24.5);
assert.equal(cur.humidity_percent, 41);
assert.equal(cur.wet_bulb_c, 16.1);
assert.equal(cur.feels_like_c, 22.5);            // 24,5 − 20 km/sa × 0,1 (Eyüpsultan rüzgârı)
assert.equal(cur.wind_speed_10m_kmh, 20);
assert.equal(cur.pressure_hpa, 1012.3);
assert.equal(cur.precipitation_1h_mm, 0.4);
assert.equal(cur.observed_at_utc, home.observed_at_utc);
assert.equal(cur.companion_observed_at_utc, eyup.observed_at_utc);
assert.equal(cur.feels_like_24h_min_c, 20);
assert.equal(cur.status, "live");
assert.equal(buildBalkonCurrent(eyup, { ...home, battery_state: "low" }, { feelsLike }).sensor_battery_state, "low");
assert.equal(cur.sensor_battery_state, null);
// Eyüpsultan nesnesi değiştirilmez.
assert.equal(eyup.temperature_2m_c, 11.0);

// Eski sensör verisi stale olur; veri yoksa null.
assert.equal(buildBalkonCurrent(eyup, { ...home, status: "stale" }, { feelsLike }).status, "stale");
assert.equal(buildBalkonCurrent(null, home, { feelsLike }), null);
assert.equal(buildBalkonCurrent(eyup, { configured: false }, { feelsLike }), null);
assert.equal(buildBalkonCurrent(eyup, { configured: true, has_data: false }, { feelsLike }), null);

// Geçmiş: her örnek için o ana kadarki son sensör ölçümü (sabit tutulur).
const eyupRows = [
  { observed_at_utc: "2026-12-07T05:00:00.000Z", temperature_c: 10, humidity_percent: 85, wind_speed_kmh: 10, rain_1h_mm: 0 },
  { observed_at_utc: "2026-12-07T05:30:00.000Z", temperature_c: 10, humidity_percent: 85, wind_speed_kmh: 10, rain_1h_mm: 0.2 },
  { observed_at_utc: "2026-12-07T06:40:00.000Z", temperature_c: 11, humidity_percent: 80, wind_speed_kmh: 20, rain_1h_mm: 0 },
  { observed_at_utc: "2026-12-07T09:00:00.000Z", temperature_c: 12, humidity_percent: 70, wind_speed_kmh: 5, rain_1h_mm: 0 }
];
const homeSamples = [
  { observed_at_utc: "2026-12-07T06:13:59.000Z", temperature_c: 24.5, humidity_percent: 41 },
  { observed_at_utc: "2026-12-07T05:10:00.000Z", temperature_c: 23.0, humidity_percent: 44 }
];
const hist = buildBalkonHistory(eyupRows, homeSamples, { feelsLike });
assert.equal(hist.length, 4);
assert.equal(hist[0].temperature_c, null);        // 05:00: ilk sensör ölçümünden (05:10) önce, ölçüm yok
assert.equal(hist[0].feels_like_c, null);
assert.equal(hist[1].temperature_c, 23.0);        // 05:30: 05:10 ölçümü sabit tutulur
assert.equal(hist[1].humidity_percent, 44);
assert.equal(hist[2].temperature_c, 24.5);        // 06:40: 06:13 ölçümü
assert.equal(hist[2].feels_like_c, 22.5);         // Eyüpsultan rüzgârı (20 km/sa) ile yeniden hesaplanır
assert.equal(hist[3].temperature_c, null);        // 09:00: son ölçüm 90 dakikadan eski, uydurma yok
// Eyüpsultan'ın kendi alanları (yağış, rüzgâr) korunur; kimlik Balkon olur.
assert.equal(hist[1].rain_1h_mm, 0.2);
assert.equal(hist[2].wind_speed_kmh, 20);
assert.equal(hist[0].station_name, "Balkon");
// Giriş dizileri sıralı olmasa da çalışır ve değiştirilmez.
assert.equal(eyupRows[0].temperature_c, 10);
assert.equal(homeSamples[0].temperature_c, 24.5);

console.log("balkon station tests passed");
