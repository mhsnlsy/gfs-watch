// Sesli sabah bülteni: site kurallarıyla tutarlı, konuşulabilir Türkçe metin.
import assert from "node:assert/strict";
import { buildMorningBulletin, modelSlots, pressureTrend, runChanges, spokenInt } from "../istanbul-gfs-worker/src/morning-bulletin.js";

const H = 3600000;
// Bülten saati: 12 Aralık 2026 Cumartesi 08:00 İstanbul (05:00Z).
const now = new Date("2026-12-12T05:00:00Z");
const run = Date.parse("2026-12-12T00:00:00Z");

// Tablo saati = geçerlilik zamanının UTC saati. Satır etiketi aralığın başlangıcı.
function ecmwfDoc(runMs, fn, runId = new Date(runMs).toISOString()) {
  const forecasts = [];
  for (let hour = 3; hour <= 120; hour += 3) {
    const valid = runMs + hour * H;
    forecasts.push({ forecast_hour: hour, valid_time_utc: new Date(valid).toISOString(), precipitation_interval_hours: 3,
      temperature_2m_c: 8, humidity_2m_percent: 70, wind_speed_10m_kmh: 8, wind_direction_10m_deg: 90,
      precipitation_interval_mm: 0, ...fn(new Date(valid)) });
  }
  return { run_id_utc: runId, forecasts };
}

// 1) Bugün 15–21 yağmur, Pazartesi kar ve tutma; lodos 35 km/sa.
const ecmwf = ecmwfDoc(run, d => {
  const day = d.getUTCDate(), h = d.getUTCHours();
  if (day === 12 && (h === 15 || h === 18)) return { precipitation_interval_mm: 2.1, temperature_2m_c: 9, humidity_2m_percent: 95, wind_speed_10m_kmh: 35, wind_direction_10m_deg: 200 };
  if (day === 12 && h >= 6) return { wind_speed_10m_kmh: 22, wind_direction_10m_deg: 210, temperature_2m_c: h === 12 ? 11.4 : 9 };
  if (day === 14) return { temperature_2m_c: 0.2, humidity_2m_percent: 95, precipitation_interval_mm: 1.5, wind_speed_10m_kmh: 15, wind_direction_10m_deg: 30 };
  return {};
});
const ecmwfPrev = ecmwfDoc(run - 12 * H, d => (d.getUTCDate() === 14 ? { temperature_2m_c: 6, humidity_2m_percent: 90, precipitation_interval_mm: 1 } : {}));
const balkon = { status: "live", temperature_2m_c: 6.4, humidity_percent: 82, feels_like_c: 3.6, pressure_hpa: 1008.6, pressure_source: "phone" };
const history = [
  { observed_at_utc: "2026-12-12T01:55:00Z", pressure_hpa: 1011.0, pressure_source: "phone" },
  { observed_at_utc: "2026-12-12T02:00:00Z", pressure_hpa: 1013.0 }, // MGM örneği: telefonla karıştırılmaz
  { observed_at_utc: "2026-12-12T04:55:00Z", pressure_hpa: 1008.6, pressure_source: "phone" },
];
const b = buildMorningBulletin({ now, balkon, balkonHistory: history, ecmwf, ecmwfPrevious: ecmwfPrev });
console.log(b.text + "\n");
assert.equal(b.ok, true);
assert.match(b.text, /^Günaydın\. Bugün 12 Aralık Cumartesi\./);
assert.match(b.text, /Balkonda şu an 6 derece, hissedilen 4 derece, nem yüzde 82\./);
assert.match(b.text, /Basınç 1009 hektopaskal ve düşüyor\./, "telefon örnekleri arasında 3 saatte −2,4 hPa");
assert.match(b.text, /Saat 15 ile 21 arası yağmur bekleniyor, toplam 4,2 milimetre\./, "tablo saati ve başlangıç etiketi");
assert.match(b.text, /Bugün en yüksek 11, en düşük 8 derece bekleniyor\./);
assert.match(b.text, /Lodos etkili, rüzgâr saatte 35 kilometreye kadar çıkacak\./);
assert.match(b.text, /Pazartesi dikkat: kar bekleniyor ve zeminde tutabilir\./, "ıslak termometre ≤ 0,9 °C kar");
assert.match(b.text, /Avrupa modeli Pazartesi için kar sinyali ekledi\./);
assert.match(b.text, /Çıkarken şemsiyeni yanına al\./);
assert.doesNotMatch(b.text, /°|km\/sa|hPa|undefined|null|NaN/, "konuşma metninde sembol ya da boş değer yok");

// 2) Islak termometre 0,9 sınırı: 1,0 °C ıslak termometre karla karışık, kar değil.
const slots = modelSlots([{ valid_time_utc: "2026-12-12T12:00:00Z", temperature_2m_c: 1.0, humidity_2m_percent: 100, precipitation_interval_mm: 1, wind_speed_10m_kmh: 5 }], 3);
assert.equal(slots[0].phase.category, "mixed");
const snowSlot = modelSlots([{ valid_time_utc: "2026-12-12T12:00:00Z", temperature_2m_c: 0.9, humidity_2m_percent: 100, precipitation_interval_mm: 1, wind_speed_10m_kmh: 5 }], 3);
assert.equal(snowSlot[0].phase.category, "snow");
// 0,1–0,19 mm kuru sayılır.
assert.equal(modelSlots([{ valid_time_utc: "2026-12-12T12:00:00Z", precipitation_interval_mm: 0.15 }], 3)[0].wet, false);

// 3) Sensör yoksa, model yoksa da bülten çıkar.
const empty = buildMorningBulletin({ now });
assert.match(empty.text, /Balkon sensöründen şu an güncel ölçüm gelmiyor\./);
assert.match(empty.text, /Bugünün model tahmini şu an alınamadı\./);
assert.doesNotMatch(empty.text, /undefined|null|NaN/);

// 4) Süren yağış ve gece yarısı.
const ongoing = ecmwfDoc(run, d => (d.getUTCDate() === 12 && d.getUTCHours() >= 3 && d.getUTCHours() <= 21
  ? { precipitation_interval_mm: 0.5, humidity_2m_percent: 95 } : {}));
assert.match(buildMorningBulletin({ now, ecmwf: ongoing }).text, /Şu andan gece yarısına kadar yağmur bekleniyor/);
const morning = ecmwfDoc(run, d => (d.getUTCDate() === 12 && (d.getUTCHours() === 6 || d.getUTCHours() === 9)
  ? { precipitation_interval_mm: 0.5, humidity_2m_percent: 95 } : {}));
assert.match(buildMorningBulletin({ now, ecmwf: morning }).text, /Şu andan saat 12'ye kadar yağmur bekleniyor/);
const evening = ecmwfDoc(run, d => (d.getUTCDate() === 12 && d.getUTCHours() === 21) || (d.getUTCDate() === 13 && d.getUTCHours() === 0)
  ? { precipitation_interval_mm: 0.8, humidity_2m_percent: 95 } : {});
assert.match(buildMorningBulletin({ now, ecmwf: evening }).text, /Saat 21'den sonra yağmur bekleniyor/);

// 5) Basınç eğilimi yalnızca aynı kaynaktan; örnek yoksa söylenmez.
assert.equal(pressureTrend({ pressure_source: "mgm" }, history), null);
assert.equal(Math.round(pressureTrend(balkon, history) * 10) / 10, -2.4);

// 6) Model değişikliği: sıcaklık ve yağış eşiği.
const a = modelSlots(ecmwfDoc(run, d => (d.getUTCDate() === 13 ? { temperature_2m_c: 4, precipitation_interval_mm: 1, humidity_2m_percent: 70 } : {})).forecasts, 3);
const p = modelSlots(ecmwfDoc(run - 6 * H, () => ({})).forecasts, 3);
const ch = runChanges("Amerikan modeli", a, p, "2026-12-12").map(c => c.text);
assert.ok(ch.includes("Amerikan modeli Pazar için yağış ekledi."), ch.join(" | "));
assert.ok(ch.includes("Amerikan modeli Pazar için 4 derece daha soğuk."), ch.join(" | "));

assert.equal(spokenInt(-2.4), "eksi 2");
assert.equal(spokenInt(-0.3), "0");

// 7) Sıcaklık değişimi bir önceki güne göre: 11 → 6 → 7 yalnızca Pazar için soğuma der.
const cooling = ecmwfDoc(run, d => {
  const day = d.getUTCDate();
  if (day === 12) return { temperature_2m_c: d.getUTCHours() === 12 ? 11 : 9 };
  if (day === 13) return { temperature_2m_c: 6 };
  if (day === 14) return { temperature_2m_c: 7 };
  return { temperature_2m_c: 7 };
});
const coolingText = buildMorningBulletin({ now, ecmwf: cooling }).text;
assert.match(coolingText, /Pazar belirgin soğuma var, en yüksek 6 derece\./);
assert.doesNotMatch(coolingText, /Pazartesi belirgin soğuma/);

// 8) Gece saatinde kapanış "İyi geceler", akşam "İyi akşamlar".
assert.match(buildMorningBulletin({ now: new Date("2026-12-11T22:30:00Z") }).text, /İyi geceler\.$/);
assert.match(buildMorningBulletin({ now: new Date("2026-12-12T16:30:00Z") }).text, /İyi akşamlar\.$/);

console.log("morning bulletin OK");
