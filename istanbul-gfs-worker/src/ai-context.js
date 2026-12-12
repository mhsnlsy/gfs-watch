// Evdeki telefonun yerel yapay zekâsına (Sensör Köprüsü) verilen kısa, düz metin hava bilgisi.
// Model yalnızca bu metne dayanarak cevap verir; bu yüzden metin sayıları açık ve kısa yazar.
//
// Kurallar sabah bülteniyle aynıdır (morning-bulletin.js): yağış türü site kuralından, saatler model
// tablolarının saatinden (geçerlilik zamanının UTC saati, TSİ olarak yazılır), yağış ECMWF'den.
// Saf fonksiyonlardan oluşur; veri toplama index.js'teki /api/ai/context yolundadır.
import { modelSlots, daySummary, dayKeyOfWall, dayName, runChanges, pressureTrend, num } from "./morning-bulletin.js";
import { tomorrowLocalWind } from "../../shared/tomorrow-local-wind.js";

const HOUR_MS = 3600000;
const TABLE_CLOCK_OFFSET_MS = 3 * HOUR_MS;
const MONTH_NAMES = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const WIND_DIR = ["kuzey (yıldız)", "kuzeydoğu (poyraz)", "doğu (gündoğusu)", "güneydoğu (keşişleme)",
  "güney (kıble)", "güneybatı (lodos)", "batı (günbatısı)", "kuzeybatı (karayel)"];
const SHORT_DIR = ["yıldız", "poyraz", "gündoğusu", "keşişleme", "kıble", "lodos", "günbatısı", "karayel"];
const SLOT_HOURS = 39; // şu andan itibaren yaklaşık bir buçuk gün
const DAYS_AHEAD = 4;

function dec(value, digits = 1) {
  const n = num(value);
  if (n === null) return null;
  const rounded = Math.round(n * 10 ** digits) / 10 ** digits;
  return String(rounded).replace(".", ",");
}
function int(value) {
  const n = num(value);
  return n === null ? null : String(Math.round(n));
}
function sector(deg) {
  const d = num(deg);
  return d === null ? null : Math.round((((d % 360) + 360) % 360) / 45) % 8;
}
function clock(ms) {
  const d = new Date(ms);
  return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");
}
function dateLabel(key) {
  const d = new Date(key + "T12:00:00Z");
  return d.getUTCDate() + " " + MONTH_NAMES[d.getUTCMonth()] + " " + dayName(key);
}

function phaseWord(cat) {
  return cat === "snow" ? "kar" : cat === "mixed" ? "karla karışık yağmur" : "yağmur";
}

function balkonLine(balkon, history) {
  if (!balkon || balkon.status !== "live" || num(balkon.temperature_2m_c) === null) {
    return "Balkon (evin dışı): şu an güncel ölçüm yok.";
  }
  const parts = [dec(balkon.temperature_2m_c) + " °C"];
  const feels = num(balkon.feels_like_c);
  if (feels !== null) parts.push("hissedilen " + dec(feels) + " °C");
  if (num(balkon.humidity_percent) !== null) parts.push("nem %" + int(balkon.humidity_percent));
  const kmh = num(balkon.wind_speed_10m_kmh);
  if (kmh !== null) {
    const s = sector(balkon.wind_direction_degrees);
    parts.push(kmh < 2 ? "rüzgâr sakin" : "rüzgâr " + (s === null ? "" : WIND_DIR[s] + " yönünden ") + Math.round(kmh) + " km/sa");
  }
  const p = num(balkon.pressure_hpa ?? balkon.actual_station_pressure_hpa);
  if (p !== null && p >= 900 && p <= 1100) {
    const trend = pressureTrend(balkon, history);
    let t = "basınç " + Math.round(p) + " hPa";
    if (trend !== null) {
      if (trend <= -1.5) t += " (son 3 saatte " + dec(Math.abs(trend)) + " hPa düştü)";
      else if (trend >= 1.5) t += " (son 3 saatte " + dec(trend) + " hPa yükseldi)";
      else t += " (son 3 saatte sabit)";
    }
    parts.push(t);
  }
  const r10 = num(balkon.precipitation_10m_mm);
  const r1 = num(balkon.precipitation_1h_mm);
  if ((r10 !== null && r10 > 0) || (r10 === null && r1 !== null && r1 > 0)) parts.push("şu an yağış var");
  else if (r1 !== null && r1 > 0) parts.push("son bir saatte " + dec(r1) + " mm yağdı, şu an durmuş");
  else if (r10 !== null || r1 !== null) parts.push("şu an yağış yok");
  return "Balkon (evin dışı, şu an): " + parts.join(", ") + ".";
}

function indoorLine(indoor) {
  if (!indoor || num(indoor.temperature_c) === null) return null;
  const age = num(indoor.age_minutes);
  if (age !== null && age > 180) return null;
  return "Evin içi (salon): " + dec(indoor.temperature_c) + " °C" +
    (num(indoor.humidity_percent) === null ? "" : ", nem %" + int(indoor.humidity_percent)) + ".";
}

function slotLine(s, todayKey) {
  const startH = new Date(s.start).getUTCHours();
  const endH = new Date(s.end).getUTCHours();
  const day = s.day === todayKey ? "Bugün" : dayName(s.day);
  const bits = [];
  if (s.temp !== null) bits.push(dec(s.temp, 0) + " °C");
  if (s.wind !== null) {
    const sec = sector(s.direction);
    bits.push("rüzgâr " + Math.round(s.wind) + " km/sa" + (sec === null || s.wind < 10 ? "" : " " + SHORT_DIR[sec]));
  }
  bits.push(s.wet ? phaseWord(s.phase.category) + " " + dec(s.mm) + " mm" : "yağış yok");
  return "- " + day + " " + String(startH).padStart(2, "0") + "–" + String(endH).padStart(2, "0") + ": " + bits.join(", ");
}

function dayLine(slots, key, todayKey, label) {
  const s = daySummary(slots, key);
  if (!s) return null;
  const day = slots.filter(x => x.day === key);
  const parts = [];
  if (s.min !== null && s.max !== null) parts.push("en düşük " + int(s.min) + ", en yüksek " + int(s.max) + " °C");
  if (s.wetCount) {
    const cats = [s.rainy ? "yağmur" : null, s.mixed ? "karla karışık yağmur" : null, s.snow ? "kar" : null].filter(Boolean);
    const spans = [];
    for (const x of day.filter(y => y.wet)) {
      const last = spans[spans.length - 1];
      if (last && x.start <= last.end) last.end = x.end; else spans.push({ start: x.start, end: x.end });
    }
    const hh = ms => String(new Date(ms).getUTCHours()).padStart(2, "0");
    parts.push(cats.join(" ve ") + ", toplam " + dec(s.rain) + " mm (" + spans.map(x => hh(x.start) + "–" + hh(x.end)).join(", ") + " arası)");
    if (s.sticks) parts.push("kar zeminde tutabilir");
    else if (s.lightSticks) parts.push("kar yer yer hafifçe tutabilir");
  } else {
    parts.push("yağış yok");
  }
  const winds = day.map(x => x.wind).filter(v => v !== null);
  if (winds.length) {
    const local = tomorrowLocalWind(day.map(x => ({ speed: x.wind, direction: x.direction })));
    parts.push("en kuvvetli rüzgâr " + Math.round(Math.max(...winds)) + " km/sa" + (local ? " (" + local.sector + " etkili)" : ""));
  }
  return "- " + (label ? label + " (" + dateLabel(key) + ")" : dateLabel(key)) + ": " + parts.join("; ") + ".";
}

/**
 * @returns {{ ok: true, text: string, generated_at_utc: string }}
 */
export function buildAiContext({ now = new Date(), balkon = null, balkonHistory = [], indoor = null,
  ecmwf = null, ecmwfPrevious = null, gfs = null, gfsPrevious = null } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const nowWall = nowMs + TABLE_CLOCK_OFFSET_MS;
  const todayKey = dayKeyOfWall(nowWall);
  // Sıra bilerek böyle: önce yavaş değişen tahmin, en sonda canlı ölçüm ve saat. Telefon bu metnin başını
  // önceden işleyip bellekte tutar; böylece soru gelince yalnızca son birkaç satırı işlemesi gerekir.
  const lines = [];

  const slots = modelSlots(ecmwf?.forecasts || ecmwf?.forecast_6_hourly, 3);
  if (!slots.length) {
    lines.push("Tahmin: model verisi şu an alınamadı.");
  } else {
    const keys = [...new Set(slots.map(s => s.day))].filter(k => k >= todayKey).slice(0, DAYS_AHEAD + 1);
    lines.push("Günlük özet:");
    keys.forEach((key, i) => {
      const label = i === 0 ? "Bugün" : i === 1 ? "Yarın" : null;
      const line = dayLine(slots, key, todayKey, label);
      if (line) lines.push(line);
    });
    const upcoming = slots.filter(s => s.end > nowWall && s.start < nowWall + SLOT_HOURS * HOUR_MS);
    if (upcoming.length) {
      lines.push("Saatlik tahmin (Avrupa modeli ECMWF, 3 saatlik aralıklar, İstanbul saati):");
      for (const s of upcoming) lines.push(slotLine(s, todayKey));
    }
  }
  const changes = [
    ...runChanges("Avrupa modeli", slots, modelSlots(ecmwfPrevious?.forecasts || ecmwfPrevious?.forecast_6_hourly, 3), todayKey),
    ...runChanges("Amerikan modeli", modelSlots(gfs?.forecast_6_hourly, 3), modelSlots(gfsPrevious?.forecast_6_hourly, 3), todayKey),
  ].sort((a, b) => b.rank - a.rank).slice(0, 3).map(c => c.text);
  if (changes.length) lines.push("Son model çıktılarındaki değişiklikler: " + changes.join(" "));
  lines.push(balkonLine(balkon, balkonHistory));
  const inside = indoorLine(indoor);
  if (inside) lines.push(inside);
  lines.push("Şu an: " + dateLabel(todayKey) + ", saat " + clock(nowWall) + " (İstanbul saati).");
  return { ok: true, text: lines.join("\n"), generated_at_utc: new Date(nowMs).toISOString() };
}
