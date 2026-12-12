// Sesli sabah bülteni: evdeki telefonun (Sensör Köprüsü) her sabah yüksek sesle okuduğu
// kısa, doğal Türkçe metin. Kural tabanlıdır; yapay zekâ kullanmaz, sayı uydurmaz.
//
// Site kurallarıyla aynı:
//  - Yağış türü tek kuraldan gelir (site/precipitation-type.js): 2 m sıcaklığı ≥ 3,2 °C ise yağmur;
//    altında ıslak termometre ≤ 0,9 °C kar, üstü karla karışık. Zeminde tutma 2 m sıcaklığa bağlı.
//  - Yağış zamanı ve miktarı ECMWF'den gelir (anasayfa yağış cümlesiyle aynı kaynak).
//  - Saatler model tablolarının saatidir: yayımlanan geçerlilik zamanı − 3 saat, TSİ olarak
//    yazılır (yani geçerlilik zamanının UTC saati). Satır etiketi aralığın BAŞLANGICIDIR.
//  - Yöresel rüzgâr adları shared/tomorrow-local-wind.js ile aynı: lodos, karayel, poyraz.
//
// Bu dosya saf fonksiyonlardan oluşur; veri toplama index.js'teki /api/bulletin yolundadır.
import "../../site/precipitation-type.js";
import { tomorrowLocalWind } from "../../shared/tomorrow-local-wind.js";

const HOUR_MS = 3600000;
const TABLE_CLOCK_OFFSET_MS = 3 * HOUR_MS; // Tablo saati: gerçek İstanbul saati ile aynı duvar saati ölçeği.
const WET_SLOT_MM = 0.2; // 0,1–0,19 mm aralıkları anasayfada kuru sayılır.
const DAY_NAMES = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
const MONTH_NAMES = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const WIND_NAMES = { lodos: "Lodos", karayel: "Karayel", poyraz: "Poyraz" };

function rules() {
  const r = globalThis.IstanbulHavasiPrecipitationRules;
  if (!r || typeof r.classify !== "function") throw new Error("Yağış türü kuralı yüklenemedi");
  return r;
}

export function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// site/weather-alerts.js ile aynı ıslak termometre formülü (Stull).
export function wetBulb(tempC, humidityPercent) {
  if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
      tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
  if (humidityPercent === 100) return tempC;
  const rh = Math.min(humidityPercent, 99);
  const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(tempC + rh) - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
  return Number.isFinite(value) ? Math.min(tempC, value) : null;
}

// Tablo saati: geçerlilik zamanının UTC alanları duvar saati olarak okunur.
export function dayKeyOfWall(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
}
export function dayName(key) { return DAY_NAMES[new Date(key + "T12:00:00Z").getUTCDay()]; }
function hourOfWall(ms) { return new Date(ms).getUTCHours(); }

// Konuşma için sayı: tam sayıya yuvarla, eksiyi sözle söyle.
export function spokenInt(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return null;
  if (n === 0) return "0";
  return n < 0 ? "eksi " + Math.abs(n) : String(n);
}
function spokenMm(value) {
  const n = Number(value);
  if (n < 1) return "1 milimetreden az";
  if (n < 10) return String(Math.round(n * 10) / 10).replace(".", ",") + " milimetre";
  return Math.round(n) + " milimetre";
}

// Model noktalarını tek biçime getir (GFS forecast_6_hourly ya da ECMWF forecasts).
export function modelSlots(points, fallbackIntervalHours) {
  const list = (Array.isArray(points) ? points : [])
    .map(p => {
      const start = Date.parse(p?.valid_time_utc || "");
      const temp = num(p?.temperature_2m_c);
      const hum = num(p?.humidity_2m_percent);
      const wind = num(p?.wind_speed_10m_kmh);
      const mm = num(p?.precipitation_interval_mm ?? p?.precipitation_6h_mm);
      const hours = num(p?.precipitation_interval_hours) || fallbackIntervalHours || 3;
      return { start, end: start + hours * HOUR_MS, hours, temp, hum, wind,
        direction: num(p?.wind_direction_10m_deg), mm };
    })
    .filter(s => Number.isFinite(s.start))
    .sort((a, b) => a.start - b.start);
  const r = rules();
  for (const s of list) {
    const wb = s.temp === null || s.hum === null ? null : wetBulb(s.temp, s.hum);
    s.phase = r.classify(s.mm, s.temp, wb, s.wind);
    s.wet = s.mm !== null && s.mm >= WET_SLOT_MM;
    s.day = dayKeyOfWall(s.start);
  }
  return list;
}

export function daySummary(slots, key) {
  const day = slots.filter(s => s.day === key);
  if (!day.length) return null;
  const temps = day.map(s => s.temp).filter(v => v !== null);
  const wet = day.filter(s => s.wet);
  const cats = new Set(wet.map(s => s.phase.category));
  return {
    key,
    max: temps.length ? Math.max(...temps) : null,
    min: temps.length ? Math.min(...temps) : null,
    rain: day.reduce((sum, s) => sum + (s.mm !== null ? Math.max(0, s.mm) : 0), 0),
    wetCount: wet.length,
    snow: cats.has("snow"),
    mixed: cats.has("mixed"),
    rainy: cats.has("rain"),
    sticks: wet.some(s => s.phase.settling === "sticks"),
    lightSticks: wet.some(s => s.phase.settling === "light"),
  };
}

function phaseWord(summary) {
  if (summary.snow && summary.rainy) return "yağmurla başlayıp kara dönebilecek yağış";
  if (summary.snow) return "kar";
  if (summary.mixed) return "karla karışık yağmur";
  return "yağmur";
}

// Kesintisiz ıslak aralıkları (tablo etiketi = başlangıç) birleştir.
function spellsOf(slots) {
  const spells = [];
  for (const s of slots.filter(x => x.wet)) {
    const last = spells[spells.length - 1];
    if (last && s.start <= last.end) {
      last.end = Math.max(last.end, s.end); last.mm += s.mm; last.slots.push(s);
    } else spells.push({ start: s.start, end: s.end, mm: s.mm, slots: [s] });
  }
  return spells;
}

function spellSentence(spell, nowWall) {
  const summary = {
    snow: spell.slots.some(s => s.phase.category === "snow"),
    mixed: spell.slots.some(s => s.phase.category === "mixed"),
    rainy: spell.slots.some(s => s.phase.category === "rain"),
  };
  const word = phaseWord(summary);
  const from = Math.max(spell.start, nowWall);
  const startHour = hourOfWall(from);
  const endHour = hourOfWall(spell.end);
  const crossesMidnight = dayKeyOfWall(spell.end - 1) !== dayKeyOfWall(from);
  const endsAtMidnight = !crossesMidnight && endHour === 0;
  let when;
  if (from <= nowWall) {
    when = crossesMidnight ? "Şu andan gece yarısından sonrasına kadar"
      : endsAtMidnight ? "Şu andan gece yarısına kadar" : "Şu andan saat " + endHour + "'e kadar";
  } else if (crossesMidnight) when = "Saat " + startHour + "'den sonra";
  else if (endsAtMidnight) when = "Saat " + startHour + " ile gece yarısı arası";
  else when = "Saat " + startHour + " ile " + endHour + " arası";
  return when + " " + word + " bekleniyor, toplam " + spokenMm(spell.mm) + ".";
}

// "'e/'den" ekleri saatten bağımsız düzgün okunsun diye sabit biçim yerine sayıya göre ek seç.
const HOUR_DATIVE = { 0: "'a", 1: "'e", 2: "'ye", 3: "'e", 4: "'e", 5: "'e", 6: "'ya", 7: "'ye", 8: "'e", 9: "'a",
  10: "'a", 11: "'e", 12: "'ye", 13: "'e", 14: "'e", 15: "'e", 16: "'ya", 17: "'ye", 18: "'e", 19: "'a",
  20: "'ye", 21: "'e", 22: "'ye", 23: "'e" };
const HOUR_ABLATIVE = { 0: "'dan", 1: "'den", 2: "'den", 3: "'ten", 4: "'ten", 5: "'ten", 6: "'dan", 7: "'den", 8: "'den", 9: "'dan",
  10: "'dan", 11: "'den", 12: "'den", 13: "'ten", 14: "'ten", 15: "'ten", 16: "'dan", 17: "'den", 18: "'den", 19: "'dan",
  20: "'den", 21: "'den", 22: "'den", 23: "'ten" };
function fixSuffixes(text) {
  return text
    .replace(/saat (\d{1,2})'e kadar/g, (m, h) => "saat " + h + HOUR_DATIVE[Number(h)] + " kadar")
    .replace(/Saat (\d{1,2})'den sonra/g, (m, h) => "Saat " + h + HOUR_ABLATIVE[Number(h)] + " sonra");
}

function greeting(nowWall) {
  const h = hourOfWall(nowWall);
  if (h >= 5 && h < 12) return "Günaydın.";
  if (h >= 12 && h < 18) return "İyi günler.";
  return "İyi akşamlar.";
}

function balkonSentences(balkon, history) {
  const out = [];
  if (!balkon || balkon.status !== "live") {
    out.push("Balkon sensöründen şu an güncel ölçüm gelmiyor.");
    return out;
  }
  const t = num(balkon.temperature_2m_c);
  const h = num(balkon.humidity_percent);
  const f = num(balkon.feels_like_c);
  if (t !== null) {
    let s = "Balkonda şu an " + spokenInt(t) + " derece";
    if (f !== null && Math.abs(f - t) >= 2) s += ", hissedilen " + spokenInt(f) + " derece";
    if (h !== null) s += ", nem yüzde " + Math.round(h);
    out.push(s + ".");
  }
  const p = num(balkon.pressure_hpa);
  if (p !== null && p >= 900 && p <= 1100) {
    let s = "Basınç " + Math.round(p) + " hektopaskal";
    const trend = pressureTrend(balkon, history);
    if (trend !== null) {
      if (trend <= -3) s += " ve son üç saatte hızla düşüyor";
      else if (trend <= -1.5) s += " ve düşüyor";
      else if (trend >= 3) s += " ve hızla yükseliyor";
      else if (trend >= 1.5) s += " ve yükseliyor";
    }
    out.push(s + ".");
  }
  return out;
}

// Yalnızca aynı kaynaktan (telefon ya da MGM) gelen örnekler karşılaştırılır.
export function pressureTrend(balkon, history) {
  const phone = balkon && balkon.pressure_source === "phone";
  const samples = (Array.isArray(history) ? history : [])
    .filter(s => phone ? s.pressure_source === "phone" : !s.pressure_source)
    .map(s => ({ t: Date.parse(s.observed_at_utc || ""), p: num(s.pressure_hpa) }))
    .filter(s => Number.isFinite(s.t) && s.p !== null && s.p >= 900 && s.p <= 1100)
    .sort((a, b) => a.t - b.t);
  if (samples.length < 2) return null;
  const last = samples[samples.length - 1];
  const target = last.t - 3 * HOUR_MS;
  const base = samples.filter(s => s.t <= target + 30 * 60000 && s.t >= target - 60 * 60000).pop();
  if (!base) return null;
  return last.p - base.p;
}

function todaySentences(ecmwfSlots, nowWall, todayKey) {
  const out = [];
  const summary = daySummary(ecmwfSlots, todayKey);
  if (!summary) return { out, summary: null };
  if (summary.max !== null && summary.min !== null) {
    if (spokenInt(summary.max) === spokenInt(summary.min)) out.push("Bugün sıcaklık " + spokenInt(summary.max) + " derece civarında seyredecek.");
    else out.push("Bugün en yüksek " + spokenInt(summary.max) + ", en düşük " + spokenInt(summary.min) + " derece bekleniyor.");
  }
  // Kalan saatlerdeki yağış: başlangıcı geçmiş olsa da hâlâ süren aralık sayılır. Bugün başlayıp
  // gece yarısından sonra da süren yağış tek parça okunur.
  const remaining = ecmwfSlots.filter(s => s.day === todayKey && s.end > nowWall);
  const spells = spellsOf(ecmwfSlots.filter(s => s.end > nowWall))
    .filter(spell => dayKeyOfWall(Math.max(spell.start, nowWall)) === todayKey).slice(0, 2);
  if (!spells.length) out.push("Gün boyunca yağış beklenmiyor.");
  else for (const spell of spells) out.push(fixSuffixes(spellSentence(spell, nowWall)));
  const settle = remaining.filter(s => s.wet);
  if (settle.some(s => s.phase.settling === "sticks")) out.push("Kar zeminde tutabilir.");
  else if (settle.some(s => s.phase.settling === "light")) out.push("Kar yer yer hafifçe tutabilir.");
  const windInfo = tomorrowLocalWind(remaining.map(s => ({ speed: s.wind, direction: s.direction })));
  const winds = remaining.map(s => s.wind).filter(v => v !== null);
  const peak = winds.length ? Math.max(...winds) : null;
  if (windInfo) {
    let s = WIND_NAMES[windInfo.sector] + " etkili";
    if (peak !== null && peak >= 25) s += ", rüzgâr saatte " + Math.round(peak) + " kilometreye kadar çıkacak";
    out.push(s + ".");
  } else if (peak !== null && peak >= 30) {
    out.push("Rüzgâr saatte " + Math.round(peak) + " kilometreye kadar çıkacak.");
  }
  return { out, summary: { ...summary, remainingWet: settle.length > 0, peakWind: peak,
    remainingSticks: settle.some(s => s.phase.settling !== "none") } };
}

function comingDaysSentences(ecmwfSlots, todayKey, todaySummary) {
  const out = [];
  const keys = [...new Set(ecmwfSlots.map(s => s.day))].filter(k => k > todayKey).slice(0, 3);
  const flags = { snowSoon: false, sticksSoon: false };
  // Sıcaklık değişimi bir önceki güne göre söylenir; aynı soğuma art arda iki kez okunmaz.
  let referenceMax = todaySummary && todaySummary.max !== null ? todaySummary.max : null;
  for (const key of keys) {
    const s = daySummary(ecmwfSlots, key);
    if (!s) continue;
    const name = dayName(key);
    if (s.wetCount && (s.snow || s.mixed)) {
      flags.snowSoon = true;
      if (s.sticks || s.lightSticks) flags.sticksSoon = true;
      if (s.snow && s.rainy) out.push(name + " dikkat: yağmur kara dönebilir.");
      else if (s.snow) out.push(name + " dikkat: kar bekleniyor" + (s.sticks ? " ve zeminde tutabilir." : "."));
      else out.push(name + " karla karışık yağmur ihtimali var.");
    } else if (s.wetCount && s.rain >= 1) {
      out.push(name + " " + (s.rain >= 15 ? "kuvvetli " : "") + "yağmur var, toplam " + spokenMm(s.rain) + ".");
    }
    if (referenceMax !== null && s.max !== null) {
      const delta = s.max - referenceMax;
      if (delta <= -4) out.push(name + " belirgin soğuma var, en yüksek " + spokenInt(s.max) + " derece.");
      else if (delta >= 4) out.push(name + " hava ısınıyor, en yüksek " + spokenInt(s.max) + " derece.");
    }
    if (s.max !== null) referenceMax = s.max;
  }
  return { out: out.slice(0, 4), flags };
}

// Son çıktı ile bir önceki çıktı arasındaki önemli farklar (bugün + iki gün).
export function runChanges(modelName, latestSlots, previousSlots, todayKey) {
  if (!latestSlots.length || !previousSlots.length) return [];
  const keys = [...new Set(latestSlots.map(s => s.day))].filter(k => k >= todayKey).slice(0, 3);
  const changes = [];
  for (const key of keys) {
    const a = daySummary(latestSlots, key);
    const b = daySummary(previousSlots, key);
    if (!a || !b) continue;
    const label = key === todayKey ? "bugün" : dayName(key);
    const forDay = key === todayKey ? "bugün için" : label + " için";
    const aSnow = a.wetCount && (a.snow || a.mixed);
    const bSnow = b.wetCount && (b.snow || b.mixed);
    if (aSnow && !bSnow) changes.push({ rank: 3, text: modelName + " " + forDay + " kar sinyali ekledi." });
    else if (!aSnow && bSnow) changes.push({ rank: 3, text: modelName + " " + forDay + " kar sinyalini kaldırdı." });
    if (a.rain >= 2 && b.rain < 1) changes.push({ rank: 2, text: modelName + " " + forDay + " yağış ekledi." });
    else if (a.rain < 1 && b.rain >= 2) changes.push({ rank: 2, text: modelName + " " + forDay + " yağışı kaldırdı." });
    else if (a.rain - b.rain >= 5) changes.push({ rank: 2, text: modelName + " " + forDay + " yağışı artırdı." });
    else if (b.rain - a.rain >= 5) changes.push({ rank: 2, text: modelName + " " + forDay + " yağışı azalttı." });
    if (a.max !== null && b.max !== null) {
      const d = a.max - b.max;
      if (d <= -2) changes.push({ rank: 1, text: modelName + " " + forDay + " " + spokenInt(Math.abs(d)) + " derece daha soğuk." });
      else if (d >= 2) changes.push({ rank: 1, text: modelName + " " + forDay + " " + spokenInt(d) + " derece daha sıcak." });
    }
  }
  return changes;
}

function adviceSentences(today, coming) {
  const out = [];
  if (today && today.remainingSticks) out.push("Araç kullanacaksan yollar kayabilir, yavaş ve dikkatli git.");
  else if (coming.sticksSoon) out.push("Araç kullanıyorsan önümüzdeki günler için kış lastiğini kontrol et.");
  if (today && today.remainingWet) out.push("Çıkarken şemsiyeni yanına al.");
  if (today && today.max !== null && today.max <= 5) out.push("Hava soğuk, kalın giyin.");
  if (today && today.peakWind !== null && today.peakWind >= 50) out.push("Kuvvetli rüzgâra karşı balkondaki eşyaları sabitle.");
  return out.slice(0, 2);
}

export function buildMorningBulletin({ now = new Date(), balkon = null, balkonHistory = [],
  ecmwf = null, ecmwfPrevious = null, gfs = null, gfsPrevious = null } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const nowWall = nowMs + TABLE_CLOCK_OFFSET_MS;
  const todayKey = dayKeyOfWall(nowWall);
  const date = new Date(nowWall);

  const ecmwfSlots = modelSlots(ecmwf?.forecasts || ecmwf?.forecast_6_hourly, 3);
  const ecmwfPrevSlots = modelSlots(ecmwfPrevious?.forecasts || ecmwfPrevious?.forecast_6_hourly, 3);
  const gfsSlots = modelSlots(gfs?.forecast_6_hourly, 3);
  const gfsPrevSlots = modelSlots(gfsPrevious?.forecast_6_hourly, 3);

  const intro = [greeting(nowWall) + " Bugün " + date.getUTCDate() + " " + MONTH_NAMES[date.getUTCMonth()] + " " +
    DAY_NAMES[date.getUTCDay()] + ". İşte İstanbul'un havası."];
  const now_ = balkonSentences(balkon, balkonHistory);
  const today = ecmwfSlots.length ? todaySentences(ecmwfSlots, nowWall, todayKey) : { out: ["Bugünün model tahmini şu an alınamadı."], summary: null };
  const coming = ecmwfSlots.length ? comingDaysSentences(ecmwfSlots, todayKey, today.summary) : { out: [], flags: {} };
  const changes = [
    ...runChanges("Avrupa modeli", ecmwfSlots, ecmwfPrevSlots, todayKey),
    ...runChanges("Amerikan modeli", gfsSlots, gfsPrevSlots, todayKey),
  ].sort((a, b) => b.rank - a.rank).slice(0, 3).map(c => c.text);
  const modelLines = changes.length ? ["Son model çıktılarında öne çıkanlar.", ...changes]
    : (ecmwfPrevSlots.length || gfsPrevSlots.length ? ["Son model çıktılarında belirgin bir değişiklik yok."] : []);
  const advice = adviceSentences(today.summary, coming.flags);
  const closingHour = hourOfWall(nowWall);
  const closing = [closingHour >= 22 || closingHour < 5 ? "İyi geceler." : closingHour >= 18 ? "İyi akşamlar." : "İyi günler."];

  const sections = [
    { id: "intro", lines: intro },
    { id: "now", lines: now_ },
    { id: "today", lines: today.out },
    { id: "coming_days", lines: coming.out },
    { id: "model_changes", lines: modelLines },
    { id: "advice", lines: advice },
    { id: "closing", lines: closing },
  ].filter(s => s.lines.length);
  const text = sections.map(s => s.lines.join(" ")).join("\n");
  return {
    ok: true,
    schema: "istanbul-havasi.morning-bulletin.v1",
    language: "tr-TR",
    generated_at_utc: new Date(nowMs).toISOString(),
    date_istanbul: todayKey,
    text,
    sections,
    sources: {
      balkon_status: balkon?.status || null,
      balkon_pressure_source: balkon?.pressure_source || null,
      ecmwf_run_utc: ecmwf?.run_id_utc || null,
      ecmwf_previous_run_utc: ecmwfPrevious?.run_id_utc || null,
      gfs_run_utc: gfs?.run_id_utc || null,
      gfs_previous_run_utc: gfsPrevious?.run_id_utc || null,
      clock: "Model saatleri tablo saatidir (geçerlilik zamanı − 3 saat, TSİ).",
    },
  };
}
