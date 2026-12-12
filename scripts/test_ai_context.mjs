// Yerel yapay zekâ için hava bilgisi: kısa, sayıları açık, bülten kurallarıyla tutarlı düz metin.
import assert from "node:assert/strict";
import { buildAiContext } from "../istanbul-gfs-worker/src/ai-context.js";

const H = 3600000;
// 12 Aralık 2026 Cumartesi 18:30 İstanbul (15:30Z).
const now = new Date("2026-12-12T15:30:00Z");
const run = Date.parse("2026-12-12T00:00:00Z");
function ecmwfDoc(runMs, fn) {
  const forecasts = [];
  for (let hour = 3; hour <= 120; hour += 3) {
    const valid = runMs + hour * H;
    forecasts.push({ valid_time_utc: new Date(valid).toISOString(), precipitation_interval_hours: 3,
      temperature_2m_c: 8, humidity_2m_percent: 70, wind_speed_10m_kmh: 8, wind_direction_10m_deg: 90,
      precipitation_interval_mm: 0, ...fn(new Date(valid)) });
  }
  return { run_id_utc: new Date(runMs).toISOString(), forecasts };
}
// Yarın (13 Aralık) 06–15 yağmur, poyraz 32 km/sa; Salı kar.
const ecmwf = ecmwfDoc(run, d => {
  const day = d.getUTCDate(), h = d.getUTCHours();
  if (day === 13 && h >= 6 && h <= 12) return { precipitation_interval_mm: 2.5, temperature_2m_c: 9, humidity_2m_percent: 95, wind_speed_10m_kmh: 32, wind_direction_10m_deg: 40 };
  if (day === 15 && h === 15) return { temperature_2m_c: 0.3, humidity_2m_percent: 96, precipitation_interval_mm: 1.2 };
  return {};
});
const balkon = { status: "live", temperature_2m_c: 9.1, feels_like_c: 7.04, humidity_percent: 82, wind_speed_10m_kmh: 14,
  wind_direction_degrees: 45, pressure_hpa: 1012.3, pressure_source: "phone", precipitation_10m_mm: 0, precipitation_1h_mm: 0 };
const indoor = { temperature_c: 21.5, humidity_percent: 48, age_minutes: 12 };
const c = buildAiContext({ now, balkon, indoor, ecmwf });
console.log(c.text + "\n");
assert.equal(c.ok, true);
assert.match(c.text, /\nŞu an: 12 Aralık Cumartesi, saat 18:30 \(İstanbul saati\)\.$/);
assert.ok(c.text.indexOf("Günlük özet") < c.text.indexOf("Balkon"), "tahmin canlı ölçümden önce gelmeli");
assert.match(c.text, /Balkon \(evin dışı, şu an\): 9,1 °C, hissedilen 7 °C, nem %82, rüzgâr kuzeydoğu \(poyraz\) yönünden 14 km\/sa, basınç 1012 hPa, şu an yağış yok\./);
assert.match(c.text, /Evin içi \(salon\): 21,5 °C, nem %48\./);
assert.match(c.text, /- Pazar 06–09: 9 °C, rüzgâr 32 km\/sa poyraz, yağmur 2,5 mm/);
assert.match(c.text, /- Yarın \(13 Aralık Pazar\): en düşük 8, en yüksek 9 °C; yağmur, toplam 7,5 mm \(06–15 arası\)/);
assert.match(c.text, /- 15 Aralık Salı: .*kar, toplam 1,2 mm \(15–18 arası\)/);
assert.doesNotMatch(c.text, /undefined|null|NaN/);
assert.ok(c.text.length < 2600, "kısa kalmalı: " + c.text.length);

// Veri yoksa da çalışır.
const empty = buildAiContext({ now });
assert.match(empty.text, /Balkon \(evin dışı\): şu an güncel ölçüm yok\./);
assert.match(empty.text, /Tahmin: model verisi şu an alınamadı\./);
// Eski iç ölçüm yazılmaz.
assert.doesNotMatch(buildAiContext({ now, indoor: { temperature_c: 20, age_minutes: 600 } }).text, /Evin içi/);
console.log("ai context OK");
