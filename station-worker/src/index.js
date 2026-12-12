import { heatIndexC } from "./heat-index.js";
import {
  ENKA_CAMERA_URL,
  cameraConsistencyProblem,
  observationFromCameraReading,
  recognizeCameraOverlay,
  recognizeCameraOverlayWithAI,
  shouldUseCameraFallback
} from "./enka-camera.js";
import { feelsLike } from "./feels-like.js";
import { buildBalkonCurrent, buildBalkonHistory } from "./balkon.js";
import { buildKoyEvObservation } from "./koy-ev.js";
import {
  collectHomeSensor,
  getHomeCurrent,
  getHomeHistory,
  shouldPollNow,
  homeFlatPayload
} from "./home-sensor.js";
import { ingestIndoor, getIndoorCurrent, getIndoorHistory, getIndoorSummary, isIndoorBucket } from "./indoor-sensor.js";
import { ingestPhonePressure, getPhonePressureCurrent, getPhonePressureHistory } from "./phone-barometer.js";
import { ingestGnssProbe, getGnssProbes } from "./gnss-probe.js";
import { ingestGnssIsta, getGnssIsta } from "./gnss-ista.js";
import { handleTelegramWebhook, handlePhonePoll, homeBotHealth } from "./home-bot.js";
import { handleAiNext, handleAiResult, expireAiJobs, homeAiHealth } from "./home-ai.js";

// Telefon barometresi isteğe bağlıdır: tablosu yoksa ya da okuma hata verirse Balkon MGM basıncıyla sürer.
async function safePhonePressureCurrent(env) {
  try { return await getPhonePressureCurrent(env); } catch (error) {
    console.warn("[PHONE PRESSURE] current read failed:", error?.message || error);
    return null;
  }
}
async function safePhonePressureHistory(env, hours) {
  try { return await getPhonePressureHistory(env, hours); } catch (error) {
    console.warn("[PHONE PRESSURE] history read failed:", error?.message || error);
    return [];
  }
}

// Telegram ev botu için durum verileri; her parça ayrı ayrı hata yalıtımlı.
async function homeBotStatusData(env) {
  const safe = async (label, fn) => {
    try { return await fn(); } catch (error) {
      console.warn("[HOME BOT] " + label + " read failed:", error?.message || error);
      return null;
    }
  };
  const [indoor, home, eyup, koy, phonePressure] = await Promise.all([
    safe("indoor", () => getIndoorCurrent(env)),
    safe("home", () => getHomeCurrent(env, wetBulbC)),
    safe("eyupsultan", () => getCurrent(env, "eyupsultan")),
    safe("canakci", () => getCurrent(env, "canakci")),
    safePhonePressureCurrent(env)
  ]);
  let balkon = null;
  try { balkon = buildBalkonCurrent(eyup, home, { feelsLike, phonePressure }); } catch (_) { balkon = null; }
  // "köy" komutu MGM Çanakçı'yı değil, ondan türetilen Köy Ev sanal istasyonunu gösterir.
  let koyEv = null;
  try { koyEv = buildKoyEvObservation(koy, feelsLike); } catch (_) { koyEv = null; }
  return { indoor, home, balkon, eyup, koy: koyEv };
}

const STATION_DEFS = {
  enka: {
    station_id: "ENKA-BALMUMCU-WEATHERLINK",
    station_name: "ENKA Balmumcu",
    source: "ENKA WeatherLink current values",
    source_url: "https://w.enka.com/weather/currentvalues.html"
  },
  eyupsultan: {
    station_id: "18101",
    station_name: "MGM Eyüpsultan",
    source: "MGM İstanbul-Eyüpsultan 18101",
    source_url: "https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=istanbul&ilce=eyupsultan"
  },
  sisli: {
    station_id: "18401",
    station_name: "MGM Şişli",
    source: "MGM İstanbul-Şişli 18401",
    source_url: "https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=istanbul&ilce=sisli"
  },
  canakci: {
    station_id: "CANAKCI-DYNAMIC",
    station_name: "MGM Çanakçı",
    source: "MGM Giresun-Çanakçı",
    source_url: "https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=Giresun&ilce=Çanakçı"
  }
};
const RETENTION_HOURS = null;
const MAX_SOURCE_AGE_MINUTES = 20;
const MAX_HISTORY_HOURS = 8760; // 1 yıllık gözlem geçmişi

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}
function asNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) && n > -900 ? n : null;
}
function round(value, digits = 1) {
  if (value === null || !Number.isFinite(value)) return null;
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}
function parseDate(value) {
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}
function ageMinutes(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? Math.max(0, (now - t) / 60000) : null;
}
function windCardinal(degrees) {
  if (degrees === null || !Number.isFinite(degrees)) return null;
  const dirs = ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
  return dirs[Math.floor((((degrees % 360) + 360) % 360 + 11.25) / 22.5) % 16];
}
function wetBulbC(tempC, humidityPercent) {
  if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
      tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
  if (humidityPercent === 100) return round(tempC, 1);
  const rh = Math.min(humidityPercent, 99);
  const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(tempC + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
    - 4.686035;
  return Number.isFinite(value) ? round(Math.min(tempC, value), 1) : null;
}
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; IstanbulHavasiStations/1.0)",
        "Cache-Control": "no-cache, no-store, max-age=0",
        "Pragma": "no-cache",
        ...(options.headers || {})
      }
    });
    if (!response.ok) throw new Error("HTTP " + response.status + " · " + url);
    return response;
  } finally {
    clearTimeout(timer);
  }
}
function decodeHtml(value) {
  return String(value || "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&deg;|&#176;/gi, "°")
    .replace(/&/gi, "&")
    .replace(/"/gi, '"')
    .replace(/&#39;|'/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}
function stripHtml(value) {
  return decodeHtml(String(value || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}
function cellRows(html) {
  const rows = [];
  const tr = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let row;
  while ((row = tr.exec(html))) {
    const cells = [];
    const cellRe = /<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let cell;
    while ((cell = cellRe.exec(row[1]))) cells.push(stripHtml(cell[2]));
    if (cells.length) rows.push(cells);
  }
  return rows;
}
function parseEnkaTimestamp(html) {
  const text = stripHtml(html);
  const match = text.match(/As\s+of\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2})\s*\(\s*UTC\s*([+-]\d{1,2}:\d{2})?\s*\)/i)
    || text.match(/As\s+of\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2})/i);
  if (!match) throw new Error("ENKA ölçüm zaman damgası bulunamadı");
  const day = Number(match[1]), month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  const hour = Number(match[4]), minute = Number(match[5]);
  let offsetMinutes = 180;
  if (match[6]) {
    const raw = match[6].trim();
    const sign = raw.startsWith("-") ? -1 : 1;
    const digits = raw.replace(/[+-]/, "").split(":");
    offsetMinutes = sign * (Number(digits[0]) * 60 + Number(digits[1]));
  }
  const stamp = Date.UTC(year, month - 1, day, hour, minute) - offsetMinutes * 60000;
  const d = new Date(stamp);
  if (!Number.isFinite(d.getTime())) throw new Error("ENKA ölçüm zamanı geçersiz");
  return d.toISOString();
}
function enkaCurrentCell(rows, label) {
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  let currentColumn = -1;
  for (const row of rows) {
    const ix = row.findIndex(cell => norm(cell) === "current value");
    if (ix >= 0) { currentColumn = ix; break; }
  }
  const wanted = norm(label);
  for (const row of rows) {
    const labelIndex = row.findIndex(cell => norm(cell).includes(wanted));
    if (labelIndex < 0) continue;
    if (currentColumn >= 0 && row[currentColumn] !== undefined && currentColumn !== labelIndex) {
      return row[currentColumn];
    }
    return row[row.length - 1];
  }
  return null;
}
function valueMatch(cell, regex, label, fallbackText) {
  const match = String(cell || "").match(regex) || String(fallbackText || "").match(regex);
  if (!match) throw new Error("ENKA " + label + " Current Value alanı okunamadı");
  return match;
}
async function fetchEnkaWeatherLink() {
  // ENKA WeatherLink is live again. Poll the current-values endpoint directly,
  // bypassing intermediate caches, and retry transient upstream failures.
  const baseUrl = "https://w.enka.com/weather/currentvalues.html";
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const url = baseUrl + "?_station_poll=" + Date.now() + "-" + attempt;
    try {
      const response = await fetchWithTimeout(url, {
        headers: {
          "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
          "Accept-Encoding": "gzip, deflate, br",
          "Cache-Control": "no-cache, no-store, max-age=0",
          "Pragma": "no-cache",
          "Referer": "https://w.enka.com/weather/",
          "User-Agent": "Mozilla/5.0 (compatible; GFS-Watch-Stations/1.0)"
        }
      }, 18000);
      if (!response.ok) throw new Error("ENKA HTTP " + response.status);
      const html = await response.text();
      if (!html || html.length < 200) throw new Error("ENKA current-values boş/eksik yanıt döndürdü");
      const rows = cellRows(html);
      const plain = stripHtml(html);
      const observedAt = parseEnkaTimestamp(html);
  const tempCell = enkaCurrentCell(rows, "Day Temperature");
  const pressureCell = enkaCurrentCell(rows, "Barometer (hPa)");
  const humidityCell = enkaCurrentCell(rows, "Humidity");
  const windCell = enkaCurrentCell(rows, "Wind");
  const dailyRainCell = enkaCurrentCell(rows, "Daily Rain");
  const tempMatch = valueMatch(tempCell, /([-+]?\d+(?:[.,]\d+)?)\s*[\u00B0\uFFFD]?\s*C/i, "Day Temperature", plain);
  const pressureMatch = valueMatch(pressureCell, /(\d{3,4}(?:[.,]\d+)?)\s*(?:hPa)?/i, "Barometer", plain);
  const humidityMatch = valueMatch(humidityCell, /(\d{1,3}(?:[.,]\d+)?)\s*%/i, "Humidity", plain);
  const windMatch = valueMatch(windCell, /\b(NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW|N|NE|E|SE|S|SW|W|NW)\b\s*(\d+(?:[.,]\d+)?)\s*kt\b/i, "Wind", plain);
  const dailyRainMatch = String(dailyRainCell || plain).match(/(\d+(?:[.,]\d+)?)\s*mm/i);
  const temperature = Number(tempMatch[1].replace(",", "."));
  const pressure = Number(pressureMatch[1].replace(",", "."));
  const humidity = Number(humidityMatch[1].replace(",", "."));
  const knots = Number(windMatch[2].replace(",", "."));
  if (!Number.isFinite(temperature) || temperature < -50 || temperature > 60) throw new Error("ENKA sıcaklığı geçersiz");
  if (!Number.isFinite(pressure) || pressure < 800 || pressure > 1100) throw new Error("ENKA basıncı geçersiz");
  if (!Number.isFinite(humidity) || humidity < 0 || humidity > 100) throw new Error("ENKA nemi geçersiz");
  if (!Number.isFinite(knots) || knots < 0 || knots > 150) throw new Error("ENKA rüzgârı geçersiz");
  const age = ageMinutes(observedAt);
  if (age === null || age > 24 * 60 || age < -5) throw new Error("ENKA ölçüm zamanı doğrulanamadı veya 24 saatten eski");
  return {
    station_id: STATION_DEFS.enka.station_id,
    station_name: STATION_DEFS.enka.station_name,
    source: STATION_DEFS.enka.source,
    source_url: STATION_DEFS.enka.source_url,
    observed_at_utc: observedAt,
    fetched_at_utc: new Date().toISOString(),
    age_minutes: round(age, 1),
    status: age > MAX_SOURCE_AGE_MINUTES ? "stale" : "live",
    is_stale: age > MAX_SOURCE_AGE_MINUTES,
    temperature_2m_c: round(temperature, 1),
    humidity_percent: round(humidity, 1),
    station_pressure_hpa: round(pressure, 1),
    actual_station_pressure_hpa: round(pressure, 1),
    wind_speed_10m_kmh: round(knots * 1.852, 1),
    wind_speed_10m_knots: round(knots, 1),
    wind_direction_cardinal: windMatch[1].toUpperCase(),
    wind_direction_degrees: null,
    wind_direction_tr: null,
    wet_bulb_c: wetBulbC(temperature, humidity),
    feels_like_c: feelsLike(temperature, humidity, round(knots * 1.852, 1)),
    precipitation_1h_mm: null,
    precipitation_10m_mm: null,
    precipitation_6h_mm: null,
    precipitation_12h_mm: null,
    precipitation_24h_mm: null,
    precipitation_daily_mm: dailyRainMatch ? round(Number(dailyRainMatch[1].replace(",", ".")), 1) : null,
    precipitation_source: "MGM 18401 · Şişli",
    observation_method: "weatherlink-current-values-current-value"
      };
    } catch (error) {
      lastError = error;
      console.warn("[ENKA WEATHERLINK RETRY] attempt " + attempt + "/3: " + (error?.message || error));
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw lastError || new Error("ENKA WeatherLink ölçümü alınamadı");
}
async function fetchEnkaCamera(env) {
  const response = await fetchWithTimeout(ENKA_CAMERA_URL + "?_station_poll=" + Date.now(), {
    headers: { "Accept": "image/jpeg", "User-Agent": "gfs-watch-stations/1.0" }
  }, 18000);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let reading = null;
  try { reading = recognizeCameraOverlay(bytes); }
  catch (error) { console.warn("[ENKA CAMERA OCR LOCAL] " + (error?.message || error) + " · trying AI OCR"); }
  if (!reading && env?.AI) reading = await recognizeCameraOverlayWithAI(bytes, env.AI);
  if (!reading) throw new Error("ENKA kamera OCR yazısı okunamadı");
  console.log("[ENKA CAMERA OCR SUCCESS] temp=" + reading.temperature_c + "°C humidity=" + reading.humidity_percent + "% pressure=" + reading.pressure_hpa + "hPa wind=" + reading.wind_knots + "kt " + (reading.wind_direction_cardinal || "?") + " observed=" + reading.observed_at_utc);
  return observationFromCameraReading(reading, MAX_SOURCE_AGE_MINUTES);
}
async function loadPreviousWeatherlinkObservation(env) {
  try {
    const row = await env.STATIONS_DB.prepare(
      "SELECT payload_json FROM station_current WHERE station_key = ?"
    ).bind("enka").first();
    if (!row?.payload_json) return null;
    const previous = JSON.parse(row.payload_json);
    if (previous.observation_method !== "weatherlink-current-values-current-value") return null;
    const age = ageMinutes(previous.observed_at_utc);
    if (age === null || age > 12 * 60) return null;
    return previous;
  } catch (error) {
    console.warn("[ENKA] önceki WeatherLink kaydı okunamadı: " + (error?.message || error));
    return null;
  }
}
async function fetchEnka(env) {
  let weatherlink = null;
  let weatherlinkError = null;

  // WeatherLink is the primary source. Any fetch/parsing/validation failure,
  // or stale/incomplete data, immediately activates the camera OCR fallback.
  try {
    weatherlink = await fetchEnkaWeatherLink();
  } catch (error) {
    weatherlinkError = error;
    console.error("[ENKA WEATHERLINK]", error && error.message ? error.message : error);
  }

  if (!shouldUseCameraFallback(weatherlink, MAX_SOURCE_AGE_MINUTES)) {
    return weatherlink;
  }

  try {
    const camera = await fetchEnkaCamera(env);
    // With no fresh WeatherLink at all, validate against the last stored
    // WeatherLink-based observation instead (never against an earlier OCR one,
    // so a bad OCR value can not lock out later good readings).
    const reference = weatherlink || await loadPreviousWeatherlinkObservation(env);
    const problem = cameraConsistencyProblem(camera, reference);
    if (camera && problem) {
      console.warn("[ENKA CAMERA OCR REJECTED] " + problem + " · WeatherLink kaydı korunuyor");
    } else if (camera) {
      console.log(
        "[ENKA] WeatherLink unavailable/stale -> camera OCR fallback active · " +
        (camera.is_stale ? "OCR ölçümü de gecikmeli" : "OCR canlı")
      );
      return camera;
    }
  } catch (error) {
    console.error("[ENKA CAMERA OCR]", error && error.message ? error.message : error);
  }

  // Preserve the last WeatherLink observation only as a last-resort stale
  // record; never pretend it is live when the primary source failed.
  if (weatherlink) return weatherlink;
  throw weatherlinkError || new Error("ENKA ölçümü alınamadı");
}
async function fetchMgmArray(url) {
  const response = await fetchWithTimeout(url + (url.includes("?") ? "&" : "?") + "_station_poll=" + Date.now(), {
    headers: {
      "Accept": "application/json",
      "Origin": "https://www.mgm.gov.tr",
      "Referer": "https://www.mgm.gov.tr/"
    }
  }, 15000);
  const payload = await response.json();
  if (!Array.isArray(payload)) throw new Error("MGM JSON dizisi bekleniyordu");
  return payload;
}
function normalizeMgmText(value) {
  return String(value || "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
function findMgmDistrictRow(rows, district) {
  const target = normalizeMgmText(district);
  const fields = ["ilce", "ilceAdi", "ilceAd", "merkezAdi", "merkezAd", "istasyonAdi", "istasyon", "aciklama", "yer"];
  return rows.find(item => fields.some(field => normalizeMgmText(item && item[field]).includes(target))) || null;
}
async function fetchMgmStation(stationKey) {
  if (stationKey === "canakci") {
    let centerError = null;
    try {
      const centers = await fetchMgmArray("https://servis.mgm.gov.tr/web/merkezler?il=Giresun&ilce=Canakci");
      if (!Array.isArray(centers) || !centers.length) throw new Error("MGM Çanakçı merkezi bulunamadı");
      const center = centers.find(item => normalizeMgmText(item && item.ilce) === "canakci") || centers[0];
      const centerId = center.merkezId;
      if (!centerId) throw new Error("MGM Çanakçı merkezId bulunamadı");
      const url = "https://servis.mgm.gov.tr/web/sondurumlar?merkezid=" + encodeURIComponent(centerId);
      const rows = await fetchMgmArray(url);
      if (!Array.isArray(rows) || !rows.length) throw new Error("MGM Çanakçı son durum verisi boş");
      const stationId = center.sondurumIstNo || center.gunlukTahminIstNo || rows[0].istNo || String(centerId);
      const row = rows.find(item => String(item.istNo || "") === String(stationId)) || rows[0];
      return { row, url, center };
    } catch (error) {
      centerError = error;
    }

    // Çanakçı'nın merkez-lookup endpoint'i zaman zaman 530 ile
    // Cloudflare Worker isteklerini reddediyor. Ana sistemi durdurmadan
    // Giresun'un toplu son-durum listesinden aynı ilçeyi bul.
    const fallbackUrls = [
      "https://servis.mgm.gov.tr/web/sondurumlar/ilTumSondurum?ilPlaka=28",
      "https://servis.mgm.gov.tr/api/sondurumlar/ilTumSondurum?ilPlaka=28"
    ];
    const fallbackAttempts = await Promise.allSettled(
      fallbackUrls.map(async url => {
        const rows = await fetchMgmArray(url);
        const row = findMgmDistrictRow(rows, "Çanakçı");
        if (!row) throw new Error("MGM Çanakçı kaydı bu uç noktada bulunamadı");
        return { row, url, center: null, fallback: true };
      })
    );
    for (const attempt of fallbackAttempts) {
      if (attempt.status === "fulfilled") {
        console.warn("[MGM FALLBACK] canakci " + attempt.value.url + " · primary lookup failed: " + String(centerError && centerError.message || centerError));
        return attempt.value;
      }
    }
    const fallbackErrors = fallbackAttempts
      .filter(item => item.status === "rejected")
      .map(item => String(item.reason && item.reason.message || item.reason))
      .filter(Boolean);
    throw new Error(
      "MGM Çanakçı primary lookup failed: " +
      String(centerError && centerError.message || centerError) +
      (fallbackErrors.length ? " | fallback: " + fallbackErrors.join(" | ") : "")
    );
  }
  const stationId = STATION_DEFS[stationKey].station_id;
  const urls = stationKey === "eyupsultan"
    ? [
        "https://servis.mgm.gov.tr/web/sondurumlar/ilTumSondurum?ilPlaka=34",
        "https://servis.mgm.gov.tr/api/sondurumlar/ilTumSondurum?ilPlaka=34",
        "https://servis.mgm.gov.tr/web/sondurumlar?istno=18101",
        "https://servis.mgm.gov.tr/api/sondurumlar?istno=18101"
      ]
    : [
        // Prefer the direct station-number endpoints. They avoid the
        // merkezid route that is currently returning 403 from MGM.
        "https://servis.mgm.gov.tr/web/sondurumlar?istno=18401",
        "https://servis.mgm.gov.tr/api/sondurumlar?istno=18401",
        "https://servis.mgm.gov.tr/web/sondurumlar?merkezid=18401",
        "https://servis.mgm.gov.tr/api/sondurumlar?merkezid=18401",
        "https://servis.mgm.gov.tr/web/sondurumlar/ilTumSondurum?ilPlaka=34",
        "https://servis.mgm.gov.tr/api/sondurumlar/ilTumSondurum?ilPlaka=34"
      ];
  const attempts = await Promise.allSettled(urls.map(async url => {
    const rows = await fetchMgmArray(url);
    const row = rows.find(item => String(item.istNo || "") === String(stationId));
    if (!row) throw new Error("MGM istasyon kaydı bulunamadı " + stationId);
    return { row, url };
  }));
  for (const attempt of attempts) {
    if (attempt.status === "fulfilled") return attempt.value;
  }
  const errors = attempts
    .filter(item => item.status === "rejected")
    .map(item => String(item.reason && item.reason.message || item.reason))
    .filter(Boolean);
  throw new Error("MGM " + stationId + " alınamadı: " + (errors[0] || "tüm uç noktalar başarısız"));
}
function observationFromMgm(stationKey, row, sourceUrl) {
  const def = STATION_DEFS[stationKey];
  const observedAt = parseDate(row.tarih || row.veriZamani || row.zaman) || new Date();
  const age = ageMinutes(observedAt.toISOString());
  const temp = asNumber(row.sicaklik);
  const humidity = asNumber(row.nem);
  const pressure = asNumber(row.denizeGoreBasinc || row.aktuelBasinc);
  const windKmh = asNumber(row.ruzgarHiz);
  const windDeg = asNumber(row.ruzgarYon);
  const rain1h = asNumber(row.yagis1Saat);
  const rain10m = asNumber(row.yagis10Dakika);
  const rain6h = asNumber(row.yagis6Saat);
  const rain12h = asNumber(row.yagis12Saat);
  const rain24h = asNumber(row.yagis24Saat);
  const rain00 = asNumber(row.yagis00Now);
  return {
    station_id: String(row.istNo || def.station_id),
    station_name: def.station_name,
    source: def.source,
    source_url: sourceUrl || def.source_url,
    observed_at_utc: observedAt.toISOString(),
    fetched_at_utc: new Date().toISOString(),
    age_minutes: age === null ? null : round(age, 1),
    status: age !== null && age > MAX_SOURCE_AGE_MINUTES ? "stale" : "live",
    is_stale: age !== null && age > MAX_SOURCE_AGE_MINUTES,
    temperature_2m_c: temp,
    humidity_percent: humidity,
    station_pressure_hpa: pressure,
    pressure_hpa: pressure,
    actual_station_pressure_hpa: pressure,
    wind_speed_10m_kmh: windKmh,
    wind_speed_10m_knots: windKmh === null ? null : round(windKmh / 1.852, 1),
    wind_direction_cardinal: windCardinal(windDeg),
    wind_direction_degrees: windDeg,
    wind_direction_tr: null,
    wet_bulb_c: wetBulbC(temp, humidity),
    feels_like_c: feelsLike(temp, humidity, windKmh),
    precipitation_1h_mm: rain1h,
    precipitation_10m_mm: rain10m,
    precipitation_6h_mm: rain6h,
    precipitation_12h_mm: rain12h,
    precipitation_24h_mm: rain24h,
    precipitation_daily_mm: rain00,
    precipitation_source: def.source,
    observation_method: "mgm-sondurumlar"
  };
}
async function storeObservation(env, stationKey, observation, triggerSource, durationMs, options = {}) {
  if (!env.STATIONS_DB) return;
  const payload = JSON.stringify(observation);
  const nowIso = new Date().toISOString();
  const statements = [
    env.STATIONS_DB.prepare(
      "INSERT OR REPLACE INTO station_current (station_key, station_id, station_name, observed_at_utc, fetched_at_utc, status, payload_json, last_error, last_success_utc, last_attempt_utc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      stationKey,
      observation.station_id || "",
      observation.station_name || stationKey,
      observation.observed_at_utc || null,
      observation.fetched_at_utc || nowIso,
      observation.status || "live",
      payload,
      null,
      nowIso,
      nowIso
    )
  ];

  // Keep the live Köy observation on the existing two-minute refresh. Only
  // the dedicated ten-minute workflow writes Çanakçı history points.
  if (options.archiveHistory !== false) {
    statements.push(env.STATIONS_DB.prepare(
      "INSERT INTO station_history (station_key, station_id, station_name, observed_at_utc, fetched_at_utc, temperature_c, humidity_percent, pressure_hpa, wind_speed_kmh, wind_direction, rain_1h_mm, rain_10m_mm, rain_6h_mm, rain_12h_mm, rain_24h_mm, rain_00_now_mm, feels_like_c, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(station_key, observed_at_utc) DO UPDATE SET " +
      "station_id=excluded.station_id, station_name=excluded.station_name, fetched_at_utc=excluded.fetched_at_utc, " +
      "temperature_c=excluded.temperature_c, humidity_percent=excluded.humidity_percent, pressure_hpa=excluded.pressure_hpa, " +
      "wind_speed_kmh=excluded.wind_speed_kmh, wind_direction=excluded.wind_direction, rain_1h_mm=excluded.rain_1h_mm, " +
      "rain_10m_mm=excluded.rain_10m_mm, rain_6h_mm=excluded.rain_6h_mm, rain_12h_mm=excluded.rain_12h_mm, " +
      "rain_24h_mm=excluded.rain_24h_mm, rain_00_now_mm=excluded.rain_00_now_mm, feels_like_c=excluded.feels_like_c, payload_json=excluded.payload_json"
    ).bind(
      stationKey,
      observation.station_id || "",
      observation.station_name || stationKey,
      observation.observed_at_utc || null,
      observation.fetched_at_utc || nowIso,
      observation.temperature_2m_c,
      observation.humidity_percent,
      observation.station_pressure_hpa,
      observation.wind_speed_10m_kmh,
      observation.wind_direction_degrees,
      observation.precipitation_1h_mm,
      observation.precipitation_10m_mm,
      observation.precipitation_6h_mm,
      observation.precipitation_12h_mm,
      observation.precipitation_24h_mm,
      observation.precipitation_daily_mm,
      observation.feels_like_c,
      payload
    ));
  }

  // A separate append-only row preserves every successful two-minute poll,
  // even while MGM repeats the same source observation timestamp.
  if (options.archiveHistory !== false) {
    statements.push(env.STATIONS_DB.prepare(
      "INSERT INTO station_poll_history (station_key, station_id, station_name, observed_at_utc, fetched_at_utc, temperature_c, humidity_percent, pressure_hpa, wind_speed_kmh, wind_direction, rain_1h_mm, rain_10m_mm, rain_6h_mm, rain_12h_mm, rain_24h_mm, rain_00_now_mm, feels_like_c, is_stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      stationKey,
      observation.station_id || "",
      observation.station_name || stationKey,
      observation.observed_at_utc || null,
      observation.fetched_at_utc || nowIso,
      observation.temperature_2m_c,
      observation.humidity_percent,
      observation.station_pressure_hpa,
      observation.wind_speed_10m_kmh,
      observation.wind_direction_degrees,
      observation.precipitation_1h_mm,
      observation.precipitation_10m_mm,
      observation.precipitation_6h_mm,
      observation.precipitation_12h_mm,
      observation.precipitation_24h_mm,
      observation.precipitation_daily_mm,
      observation.feels_like_c,
      observation.is_stale || observation.status === "stale" ? 1 : 0
    ));
  }

  statements.push(env.STATIONS_DB.prepare(
    "INSERT INTO station_collection_diagnostics (station_key, last_attempt_utc, last_success_utc, last_error, last_trigger_source, collection_duration_ms) VALUES (?, ?, ?, NULL, ?, ?) " +
    "ON CONFLICT(station_key) DO UPDATE SET last_attempt_utc=excluded.last_attempt_utc, last_success_utc=excluded.last_success_utc, last_error=NULL, last_trigger_source=excluded.last_trigger_source, collection_duration_ms=excluded.collection_duration_ms"
  ).bind(stationKey, nowIso, nowIso, triggerSource || "unknown", Math.max(0, Math.round(durationMs || 0))));

  await env.STATIONS_DB.batch(statements);
}
async function recordCollectionFailure(env, stationKey, error, triggerSource, durationMs) {
  if (!env.STATIONS_DB) return;
  const nowIso = new Date().toISOString();
  const message = String(error && error.message || error || "Unknown collection error").slice(0, 1200);
  const diagnostic = env.STATIONS_DB.prepare(
    "INSERT INTO station_collection_diagnostics (station_key, last_attempt_utc, last_success_utc, last_error, last_trigger_source, collection_duration_ms) VALUES (?, ?, NULL, ?, ?, ?) " +
    "ON CONFLICT(station_key) DO UPDATE SET last_attempt_utc=excluded.last_attempt_utc, last_error=excluded.last_error, last_trigger_source=excluded.last_trigger_source, collection_duration_ms=excluded.collection_duration_ms"
  ).bind(stationKey, nowIso, message, triggerSource || "unknown", Math.max(0, Math.round(durationMs || 0)));
  const current = env.STATIONS_DB.prepare(
    "UPDATE station_current SET last_error = ?, last_attempt_utc = ? WHERE station_key = ?"
  ).bind(message, nowIso, stationKey);
  await env.STATIONS_DB.batch([diagnostic, current]);
  try {
    await env.STATIONS_DB.prepare(
      "INSERT INTO station_collection_failures (station_key, attempted_at_utc, trigger_source, error, duration_ms) VALUES (?, ?, ?, ?, ?)"
    ).bind(stationKey, nowIso, triggerSource || "unknown", message, Math.max(0, Math.round(durationMs || 0))).run();
  } catch (logError) {
    console.error("[COLLECT FAILURE LOG " + stationKey + "]", logError && logError.message || logError);
  }
}

async function pruneHistory(env) {
  try {
    await env.STATIONS_DB.prepare(
      "DELETE FROM station_collection_failures WHERE attempted_at_utc < ?"
    ).bind(new Date(Date.now() - 14 * 86400000).toISOString()).run();
  } catch (_) { /* tablo henüz yoksa sessiz geç */ }
  // Station history is intentionally retained indefinitely. The API still limits
  // the requested window/response size, but the underlying D1 archive is not pruned.
  if (RETENTION_HOURS !== null) {
    await env.STATIONS_DB.prepare(
      "DELETE FROM station_history WHERE fetched_at_utc < ?"
    ).bind(new Date(Date.now() - RETENTION_HOURS * 3600000).toISOString()).run();
  }
}
async function collectOne(env, stationKey, triggerSource, options = {}) {
  const startedAt = Date.now();
  try {
    let observation;
    if (stationKey === "enka") {
      observation = await fetchEnka(env);
    } else {
      // Tüm MGM uç noktaları aynı anda hata verirse (kısa süreli ret/yavaşlama) bir kez daha dene.
      let fetched;
      try {
        fetched = await fetchMgmStation(stationKey);
      } catch (firstError) {
        console.warn("[MGM RETRY " + stationKey + "]", String(firstError && firstError.message || firstError));
        await new Promise(resolve => setTimeout(resolve, 4000));
        fetched = await fetchMgmStation(stationKey);
      }
      observation = observationFromMgm(stationKey, fetched.row, fetched.url);
    }
    const durationMs = Date.now() - startedAt;
    await storeObservation(env, stationKey, observation, triggerSource, durationMs, options);
    return {
      ok: true,
      status: observation.status || "live",
      observed_at_utc: observation.observed_at_utc || null,
      observation_method: observation.observation_method || null,
      duration_ms: durationMs
    };
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const message = String(error && error.message || error);
    console.error("[COLLECT " + stationKey + "]", message);
    try {
      await recordCollectionFailure(env, stationKey, error, triggerSource, durationMs);
    } catch (diagnosticError) {
      console.error("[COLLECT DIAGNOSTIC " + stationKey + "]", diagnosticError && diagnosticError.message || diagnosticError);
    }
    return { ok: false, error: message, duration_ms: durationMs };
  }
}

async function collectAll(env, triggerSource = "unknown") {
  // Every live station is polled every two minutes. station_history remains the
  // de-duplicated source-observation archive for existing graph consumers;
  // station_poll_history is append-only and records every successful poll so
  // min/max calculations retain the true two-minute checking cadence.
  const collected = await Promise.all(
    Object.keys(STATION_DEFS).map(async key => ({
      key,
      result: await collectOne(env, key, triggerSource, { archiveHistory: true })
    }))
  );
  const results = Object.fromEntries(collected.map(item => [item.key, item.result]));
  await pruneHistory(env);
  return results;
}
async function getCurrent(env, stationKey) {
  const row = await env.STATIONS_DB.prepare(
    "SELECT payload_json FROM station_current WHERE station_key = ?"
  ).bind(stationKey).first();
  return row ? JSON.parse(row.payload_json) : null;
}
function buildLocalDailyRainAccounting(samples, firstDate = "0000-01-01") {
  const totals = new Map();
  const series = [];
  let previous = null;
  const directGapMs = 15 * 60 * 1000;
  const crossCheckedGapMs = 60 * 60 * 1000;
  const localOffsetMs = 3 * 60 * 60 * 1000;
  const numeric = value => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number > -900 ? number : null;
  };
  const ensureBucket = localDate => {
    if (!totals.has(localDate)) totals.set(localDate, {
      total_mm: 0, sample_count: 0, complete: true,
      last_sample_at_utc: null, invalid_reason: null
    });
    return totals.get(localDate);
  };
  const markIncomplete = (localDate, reason) => {
    if (!localDate || localDate < firstDate) return;
    const bucket = ensureBucket(localDate);
    bucket.complete = false;
    bucket.invalid_reason = bucket.invalid_reason || reason;
  };
  const roundOne = value => Math.round((value + Number.EPSILON) * 10) / 10;

  for (const sample of samples || []) {
    const raw = numeric(sample?.rain_00_now_mm);
    if (raw === null || raw < 0) continue;
    const observationTime = sample.observed_at_utc || sample.fetched_at_utc;
    const observationMs = Date.parse(observationTime || "");
    const fetchedTime = sample.fetched_at_utc || observationTime;
    const fetchedMs = Date.parse(fetchedTime || "");
    if (!Number.isFinite(observationMs) || !Number.isFinite(fetchedMs)) continue;

    const local = new Date(observationMs + localOffsetMs);
    const localDate = local.toISOString().slice(0, 10);
    const localMinutes = local.getUTCHours() * 60 + local.getUTCMinutes();
    const bucket = localDate >= firstDate ? ensureBucket(localDate) : null;
    let increment = null;
    let invalidReason = null;

    if (!previous) {
      invalidReason = "missing-baseline";
    } else {
      const gapMs = fetchedMs - previous.fetchedMs;
      const crossedLocalDate = localDate !== previous.localDate;
      const overlapsCounterResetWindow = previous.localDate === localDate &&
        previous.localMinutes < 210 && localMinutes > 150;

      if (!Number.isFinite(gapMs) || gapMs <= 0 || gapMs > crossCheckedGapMs) {
        invalidReason = "poll-gap-over-60-minutes";
        markIncomplete(previous.localDate, invalidReason);
      } else if (gapMs > directGapMs && crossedLocalDate) {
        // A rolling counter delta cannot be divided reliably between two TSİ days.
        invalidReason = "long-interval-crosses-local-midnight";
        markIncomplete(previous.localDate, invalidReason);
      } else if (gapMs > directGapMs && overlapsCounterResetWindow) {
        // A long interval around MGM's ~03:00 reset can hide rainfall before the reset.
        invalidReason = "long-gap-crosses-mgm-counter-reset";
        markIncomplete(previous.localDate, invalidReason);
      } else if (raw < previous.raw - 0.05) {
        // MGM's yagis00Now counter normally rolls over around 03:00 TSİ.
        // A decrease at another time is a correction/reset, not new rainfall.
        if (localMinutes >= 150 && localMinutes <= 210 && gapMs <= directGapMs) increment = raw;
        else {
          invalidReason = "unexpected-counter-reset";
          markIncomplete(previous.localDate, invalidReason);
        }
      } else {
        increment = Math.max(0, raw - previous.raw);
      }

      if (increment !== null) {
        // A missed poll is recoverable only when the entire same-day increment is bounded by MGM's rolling one-hour measurement.
        const rain1h = numeric(sample.rain_1h_mm);
        if (gapMs > directGapMs && (rain1h === null || rain1h < 0)) {
          increment = null;
          invalidReason = "long-interval-missing-mgm-1h-cross-check";
        } else if (rain1h !== null && increment > rain1h + Math.max(0.5, rain1h * 0.15)) {
          increment = null;
          invalidReason = "counter-increment-exceeds-mgm-1h-rainfall";
        }
      }
    }

    if (bucket) {
      bucket.sample_count += 1;
      bucket.last_sample_at_utc = fetchedTime;
      if (increment === null) {
        bucket.complete = false;
        bucket.invalid_reason = bucket.invalid_reason || invalidReason || "rainfall-interval-unverified";
      } else {
        bucket.total_mm += increment;
      }
      // Local-day rainfall is a subset of this station's rolling 24-hour amount.
      // The 24-hour field is a cross-check, not a substitute for the daily sum.
      const rain24h = numeric(sample.rain_24h_mm);
      if (rain24h !== null && bucket.total_mm > rain24h + Math.max(0.5, rain24h * 0.1)) {
        bucket.complete = false;
        bucket.invalid_reason = bucket.invalid_reason || "local-day-total-exceeds-mgm-24h-rainfall";
      }
    }

    previous = { raw, fetchedMs, localDate, localMinutes };
    series.push({
      observed_at_utc: observationTime,
      fetched_at_utc: fetchedTime,
      local_date: localDate,
      daily_total_mm: bucket && bucket.complete ? roundOne(bucket.total_mm) : null,
      increment_mm: increment === null ? null : increment,
      complete: Boolean(bucket && bucket.complete),
      invalid_reason: bucket?.invalid_reason || invalidReason || null
    });
  }
  for (const bucket of totals.values()) bucket.total_mm = roundOne(bucket.total_mm);
  return { totals, series };
}

function buildLocalDailyRainTotals(samples, monthStartDate) {
  return buildLocalDailyRainAccounting(samples, monthStartDate).totals;
}

function resolveLocalMonthWindow(requestedYear, requestedMonth, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const local = {};
  for (const part of parts) {
    if (part.type !== "literal") local[part.type] = Number(part.value);
  }

  const year = requestedYear === null || requestedYear === undefined ? local.year : Number(requestedYear);
  const month = requestedMonth === null || requestedMonth === undefined ? local.month : Number(requestedMonth);
  if (!Number.isInteger(year) || year < 2000 || year > 9999 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Requested climate month is invalid");
  }
  if (year > local.year || (year === local.year && month > local.month)) {
    throw new Error("Future climate months are not available");
  }

  const isCurrentMonth = year === local.year && month === local.month;
  const monthStartMs = Date.UTC(year, month - 1, 1) - 3 * 3600000;
  const monthEndMs = Date.UTC(year, month, 1) - 3 * 3600000;
  if (monthStartMs < now.getTime() - MAX_HISTORY_HOURS * 3600000) {
    throw new Error("Requested month is outside the retained station history");
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysElapsed = isCurrentMonth ? local.day : daysInMonth;
  const periodDay = isCurrentMonth ? local.day : daysInMonth;
  const periodDate = year + "-" + String(month).padStart(2, "0") + "-" +
    String(periodDay).padStart(2, "0");

  return {
    year,
    month,
    isCurrentMonth,
    daysElapsed,
    periodDate,
    monthStartUtc: new Date(monthStartMs).toISOString(),
    monthEndUtc: new Date(monthEndMs).toISOString()
  };
}

const MONTH_END_SNAPSHOT_CRON = "59 20 * * *";

function getLocalMonthSnapshotTarget(scheduledTime) {
  const date = scheduledTime instanceof Date ? scheduledTime : new Date(Number(scheduledTime));
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const local = {};
  for (const part of parts) {
    if (part.type !== "literal") local[part.type] = Number(part.value);
  }
  const daysInMonth = new Date(Date.UTC(local.year, local.month, 0)).getUTCDate();
  if (local.hour !== 23 || local.minute !== 59 || local.day !== daysInMonth) return null;
  return { year: local.year, month: local.month };
}

async function readMonthlyClimateSnapshot(env, stationKey, year, month) {
  const row = await env.STATIONS_DB.prepare(
    "SELECT snapshot_json FROM station_monthly_climate_snapshots " +
    "WHERE station_key = ? AND year = ? AND month = ? LIMIT 1"
  ).bind(stationKey, year, month).first();
  if (!row?.snapshot_json) return null;
  try {
    const snapshot = JSON.parse(row.snapshot_json);
    if (snapshot?.ok !== true || snapshot?.station?.key !== stationKey ||
        Number(snapshot?.month?.year) !== year || Number(snapshot?.month?.month) !== month ||
        snapshot?.snapshot?.status !== "final") {
      throw new Error("Stored monthly climate snapshot failed its identity check");
    }
    return snapshot;
  } catch (error) {
    console.error("[MONTHLY CLIMATE SNAPSHOT] Invalid stored snapshot", stationKey, year, month,
      error && error.message || error);
    throw new Error("Stored monthly climate snapshot is invalid");
  }
}

async function createMonthlyClimateSnapshot(env, stationKey, year, month, options = {}) {
  const existing = await readMonthlyClimateSnapshot(env, stationKey, year, month);
  if (existing) return existing;

  // Calculate a closed month once; historical reads afterwards use the stored JSON.
  const summary = await getCurrentMonthClimate(env, stationKey, year, month);
  const capturedAtUtc = new Date().toISOString();
  const periodEndLocal = summary.period_date + "T23:59:00+03:00";
  const snapshot = {
    ...summary,
    is_current_month: false,
    today: null,
    snapshot: {
      status: "final",
      period_end_local: periodEndLocal,
      captured_at_utc: capturedAtUtc,
      scheduled_time_utc: options.scheduledTimeUtc || null,
      created_by: options.createdBy || "historical-backfill"
    }
  };

  await env.STATIONS_DB.prepare(
    "INSERT OR IGNORE INTO station_monthly_climate_snapshots " +
    "(station_key, year, month, period_end_local, captured_at_utc, snapshot_json) " +
    "VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(
    stationKey, year, month, periodEndLocal, capturedAtUtc, JSON.stringify(snapshot)
  ).run();

  // Read back the row so concurrent requests always receive the one immutable winner.
  return await readMonthlyClimateSnapshot(env, stationKey, year, month) || snapshot;
}

async function getCurrentMonthClimate(env, stationKey, requestedYear = null, requestedMonth = null) {
  if (!["canakci", "eyupsultan"].includes(stationKey) || !STATION_DEFS[stationKey]) {
    throw new Error("Monthly climate observations are not available for station " + stationKey);
  }
  const stationDef = STATION_DEFS[stationKey];
  if (!env.STATIONS_DB) throw new Error("Station D1 binding is unavailable");

  const period = resolveLocalMonthWindow(requestedYear, requestedMonth);
  const { year, month, isCurrentMonth, daysElapsed, periodDate, monthStartUtc, monthEndUtc } = period;
  const nowUtc = new Date().toISOString();
  const monthEndUtcEffective = isCurrentMonth ? nowUtc : monthEndUtc;

  // MGM's yagis00Now counter rolls over around 03:00 TSİ. Rebuild rainfall
  // from successive counter increments, assigning each increment to the
  // Europe/Istanbul date of the later observation. This also works for a
  // selected historical month because the previous counter sample is loaded
  // as the baseline and the query is bounded by the selected month's end.
  const [result, previousRain, monthRain] = await Promise.all([
    env.STATIONS_DB.prepare(
      "SELECT date(COALESCE(observed_at_utc, fetched_at_utc), '+3 hours') AS local_date, " +
      "COUNT(*) AS sample_count, COUNT(temperature_c) AS temperature_samples, " +
      "AVG(temperature_c) AS mean_temperature_c, MIN(temperature_c) AS min_temperature_c, " +
      "MAX(temperature_c) AS max_temperature_c, AVG(wind_speed_kmh) AS mean_wind_kmh, " +
      "MAX(wind_speed_kmh) AS max_wind_kmh, MAX(fetched_at_utc) AS last_sample_at_utc " +
      "FROM station_poll_history WHERE station_key = ? " +
      "AND COALESCE(observed_at_utc, fetched_at_utc) >= ? " +
      "AND COALESCE(observed_at_utc, fetched_at_utc) < ? AND fetched_at_utc < ? " +
      "AND COALESCE(is_stale, 0) = 0 " +
      "GROUP BY date(COALESCE(observed_at_utc, fetched_at_utc), '+3 hours') ORDER BY local_date"
    ).bind(stationKey, monthStartUtc, monthEndUtcEffective, monthEndUtcEffective).all(),
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, fetched_at_utc, rain_00_now_mm, rain_1h_mm, rain_24h_mm FROM station_poll_history " +
      "WHERE station_key = ? AND COALESCE(observed_at_utc, fetched_at_utc) < ? " +
      "AND fetched_at_utc < ? AND rain_00_now_mm IS NOT NULL AND COALESCE(is_stale, 0) = 0 " +
      "ORDER BY fetched_at_utc DESC LIMIT 1"
    ).bind(stationKey, monthStartUtc, monthStartUtc).first(),
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, fetched_at_utc, rain_00_now_mm, rain_1h_mm, rain_24h_mm FROM station_poll_history " +
      "WHERE station_key = ? AND COALESCE(observed_at_utc, fetched_at_utc) >= ? " +
      "AND COALESCE(observed_at_utc, fetched_at_utc) < ? AND fetched_at_utc < ? " +
      "AND rain_00_now_mm IS NOT NULL AND COALESCE(is_stale, 0) = 0 " +
      "ORDER BY fetched_at_utc ASC"
    ).bind(stationKey, monthStartUtc, monthEndUtcEffective, monthEndUtcEffective).all()
  ]);
  const rainSamples = [...(previousRain ? [previousRain] : []), ...((monthRain && monthRain.results) || [])];
  const monthStartDate = year + "-" + String(month).padStart(2, "0") + "-01";
  const rainAccounting = buildLocalDailyRainAccounting(rainSamples, monthStartDate);
  const rainByDate = rainAccounting.totals;
  const daily = (result.results || []).map(row => {
    const rain = rainByDate.get(row.local_date);
    const rainfallComplete = Boolean(rain && rain.complete && rain.sample_count > 0);
    return {
      date: row.local_date,
      sample_count: Number(row.sample_count || 0),
      temperature_samples: Number(row.temperature_samples || 0),
      mean_temperature_c: round(asNumber(row.mean_temperature_c), 2),
      min_temperature_c: round(asNumber(row.min_temperature_c), 1),
      max_temperature_c: round(asNumber(row.max_temperature_c), 1),
      mean_wind_kmh: round(asNumber(row.mean_wind_kmh), 1),
      max_wind_kmh: round(asNumber(row.max_wind_kmh), 1),
      precipitation_mm: rainfallComplete ? round(rain.total_mm, 1) : null,
      precipitation_samples: Number(rain?.sample_count || 0),
      precipitation_complete: rainfallComplete,
      precipitation_invalid_reason: rain?.invalid_reason || null,
      last_sample_at_utc: row.last_sample_at_utc || null
    };
  });

  const temperatureDays = daily.filter(row => row.temperature_samples > 0);
  const precipitationDays = daily.filter(row => row.precipitation_mm !== null && row.precipitation_complete === true);
  const windDays = daily.filter(row => row.mean_wind_kmh !== null);
  const today = isCurrentMonth ? daily.find(row => row.date === periodDate) || null : null;
  const averageOf = values => {
    const valid = values.filter(value => Number.isFinite(value));
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  };
  const sumKnown = values => {
    const valid = values.filter(value => Number.isFinite(value));
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) : null;
  };

  const current = await getCurrent(env, stationKey);
  if (stationKey === "eyupsultan" && current?.station_id &&
      String(current.station_id) !== String(stationDef.station_id)) {
    throw new Error("MGM Eyüpsultan station identity mismatch: expected " + stationDef.station_id +
      ", received " + current.station_id);
  }
  const currentTemperature = asNumber(current?.temperature_2m_c);
  const daysWithTemperature = temperatureDays.length;
  const expectedDays = daysElapsed;
  const latestDailySample = daily.reduce((latest, row) =>
    !latest || String(row.last_sample_at_utc || "") > String(latest.last_sample_at_utc || "") ? row : latest,
  null);

  return {
    ok: true,
    schema: "koy-station-month.v1",
    source: stationDef.source + " · station history in Cloudflare D1",
    quality_control: stationDef.source + " raw observations; TSİ daily rainfall is rebuilt from yagis00Now increments, checked against yagis1Saat and bounded by yagis24Saat; gaps up to 15 minutes are checked directly, 15–60 minute same-day gaps are accepted only when yagis1Saat corroborates the increment, and longer gaps or ambiguous day/reset boundaries invalidate the affected day",
    station: {
      key: stationKey,
      station_id: String(current?.station_id || (stationKey === "eyupsultan" ? stationDef.station_id : "")) || null,
      station_name: current?.station_name || stationDef.station_name,
      source_url: current?.source_url || stationDef.source_url
    },
    period_date: periodDate,
    is_current_month: isCurrentMonth,
    rainfall_accounting: {
      day_boundary: "Europe/Istanbul 00:00",
      source_station: stationKey === "eyupsultan" ? "MGM Eyüpsultan 18101" : stationDef.source,
      source_counter: "MGM yagis00Now",
      method: "successive station-counter increments assigned to the Europe/Istanbul date of each observation",
      expected_counter_reset_window_local: "02:30–03:30",
      interval_cross_check: "MGM yagis1Saat; an increment may not exceed the rolling 1-hour measurement by more than max(0.5 mm, 15%)",
      daily_total_cross_check: "MGM yagis24Saat; local-day total may not exceed rolling 24-hour rainfall by more than max(0.5 mm, 10%)",
      unexpected_counter_reset: "daily total is invalidated; the suspicious decrease is not counted as rainfall",
      max_direct_poll_gap_minutes: 15,
      max_cross_checked_poll_gap_minutes: 60,
      extended_gap_cross_check: "15–60 minute gaps are accepted only when MGM yagis1Saat is present and confirms the counter increment; intervals crossing TSİ midnight or the counter-reset window are rejected"
    },
    month: {
      year,
      month,
      days_elapsed: expectedDays,
      days_with_temperature: daysWithTemperature,
      days_with_precipitation: precipitationDays.length,
      days_with_wind: windDays.length,
      temperature_coverage_percent: round(expectedDays ? daysWithTemperature / expectedDays * 100 : 0, 1),
      precipitation_coverage_percent: round(expectedDays ? precipitationDays.length / expectedDays * 100 : 0, 1),
      wind_coverage_percent: round(expectedDays ? windDays.length / expectedDays * 100 : 0, 1),
      avg_temp_c: round(averageOf(temperatureDays.map(row => row.mean_temperature_c)), 1),
      high_c: temperatureDays.length
        ? round(Math.max(...temperatureDays.map(row => row.max_temperature_c).filter(Number.isFinite)), 1)
        : null,
      low_c: temperatureDays.length
        ? round(Math.min(...temperatureDays.map(row => row.min_temperature_c).filter(Number.isFinite)), 1)
        : null,
      precipitation_mm: sumKnown(precipitationDays.map(row => row.precipitation_mm)),
      avg_wind_kmh: round(averageOf(windDays.map(row => row.mean_wind_kmh)), 1),
      max_wind_kmh: windDays.length
        ? round(Math.max(...windDays.map(row => row.max_wind_kmh).filter(Number.isFinite)), 1)
        : null,
      sample_count: daily.reduce((sum, row) => sum + row.sample_count, 0)
    },
    today: today ? {
      date: today.date,
      mean_temp_c: today.mean_temperature_c,
      temperature_samples: today.temperature_samples,
      high_c: today.max_temperature_c,
      low_c: today.min_temperature_c,
      precipitation_mm: today.precipitation_mm,
      precipitation_complete: today.precipitation_complete,
      precipitation_invalid_reason: today.precipitation_invalid_reason,
      avg_wind_kmh: today.mean_wind_kmh,
      max_wind_kmh: today.max_wind_kmh,
      sample_count: today.sample_count,
      last_sample_at_utc: today.last_sample_at_utc
    } : null,
    current: current ? {
      temperature_c: currentTemperature,
      status: current.status || null,
      is_stale: Boolean(current.is_stale),
      observed_at_utc: current.observed_at_utc || null,
      fetched_at_utc: current.fetched_at_utc || null,
      age_minutes: asNumber(current.age_minutes),
      source: current.source || stationDef.source
    } : null,
    coverage: {
      expected_days: expectedDays,
      temperature_days: daysWithTemperature,
      missing_temperature_days: Math.max(0, expectedDays - daysWithTemperature),
      precipitation_days: precipitationDays.length,
      missing_precipitation_days: Math.max(0, expectedDays - precipitationDays.length),
      wind_days: windDays.length,
      missing_wind_days: Math.max(0, expectedDays - windDays.length),
      latest_sample_at_utc: latestDailySample?.last_sample_at_utc || null
    },
    daily,
    updated_at_utc: nowUtc
  };
}




function windChillC(temperatureC, windKmh) {
  if (!Number.isFinite(temperatureC) || !Number.isFinite(windKmh) || temperatureC > 10 || windKmh < 4.8) return null;
  return round(13.12 + 0.6215 * temperatureC - 11.37 * Math.pow(windKmh, 0.16) + 0.3965 * temperatureC * Math.pow(windKmh, 0.16), 1);
}


async function getHistoryGraph(env, stationKey, hours, bucketMinutes) {
  const safeBucket = Math.max(10, Math.min(120, Number.isFinite(bucketMinutes) ? bucketMinutes : 30));
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const bucketSeconds = safeBucket * 60;
  // Daily-rain reconstruction needs the complete MGM two-minute counter sequence.
  // The home graph supports up to 30 days, so retain that window plus one baseline poll.
  const rainSince = new Date(Date.now() - Math.min(hours, 720) * 3600000).toISOString();
  const [aggregate, previousRain, rainHistory] = await Promise.all([
    env.STATIONS_DB.prepare(
      "SELECT CAST(strftime('%s', fetched_at_utc) / ? AS INTEGER) * ? AS bucket_epoch, " +
      "AVG(temperature_c) AS temperature_c, AVG(humidity_percent) AS humidity_percent, " +
      "AVG(pressure_hpa) AS pressure_hpa, AVG(wind_speed_kmh) AS wind_speed_kmh, " +
      "AVG(wind_direction) AS wind_direction, MAX(rain_1h_mm) AS rain_1h_mm, " +
      "MAX(rain_10m_mm) AS rain_10m_mm, MAX(rain_6h_mm) AS rain_6h_mm, " +
      "MAX(rain_12h_mm) AS rain_12h_mm, MAX(rain_24h_mm) AS rain_24h_mm, " +
      "MAX(rain_00_now_mm) AS rain_00_now_mm, AVG(feels_like_c) AS feels_like_c, " +
      "COUNT(*) AS sample_count, MAX(fetched_at_utc) AS latest_fetched_at_utc " +
      "FROM station_poll_history WHERE station_key = ? AND fetched_at_utc >= ? " +
      "GROUP BY bucket_epoch ORDER BY bucket_epoch ASC LIMIT 20000"
    ).bind(bucketSeconds, bucketSeconds, stationKey, since).all(),
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, fetched_at_utc, rain_00_now_mm, rain_1h_mm, rain_24h_mm " +
      "FROM station_poll_history WHERE station_key = ? AND fetched_at_utc < ? " +
      "AND COALESCE(is_stale, 0) = 0 ORDER BY fetched_at_utc DESC LIMIT 1"
    ).bind(stationKey, rainSince).first(),
    env.STATIONS_DB.prepare(
      "SELECT observed_at_utc, fetched_at_utc, rain_00_now_mm, rain_1h_mm, rain_24h_mm " +
      "FROM station_poll_history WHERE station_key = ? AND fetched_at_utc >= ? " +
      "AND COALESCE(is_stale, 0) = 0 ORDER BY fetched_at_utc ASC LIMIT 40000"
    ).bind(stationKey, rainSince).all()
  ]);

  const rainSamples = [
    ...(previousRain ? [previousRain] : []),
    ...((rainHistory && rainHistory.results) || [])
  ];
  const rainAccounting = buildLocalDailyRainAccounting(rainSamples, "0000-01-01");
  const rainByBucket = new Map();
  const bucketMs = bucketSeconds * 1000;
  // MGM does not publish a usable 10-minute rainfall value for these stations
  // (yagis10Dakika is empty), so derive it from verified counter increments:
  // the rain that fell in the 10 minutes up to each poll, max per bucket.
  const tenMinutesMs = 10 * 60 * 1000;
  const recentIncrements = [];
  for (const point of rainAccounting.series) {
    const fetchedMs = Date.parse(point.fetched_at_utc || point.observed_at_utc || "");
    if (!Number.isFinite(fetchedMs)) continue;
    const bucketEpoch = Math.floor(fetchedMs / bucketMs) * bucketSeconds;
    let rain10m = null;
    if (point.increment_mm !== null && point.increment_mm !== undefined) {
      recentIncrements.push({ ms: fetchedMs, mm: point.increment_mm });
      while (recentIncrements.length && recentIncrements[0].ms <= fetchedMs - tenMinutesMs) recentIncrements.shift();
      rain10m = recentIncrements.reduce((sum, item) => sum + item.mm, 0);
    } else {
      recentIncrements.length = 0;
    }
    const existing = rainByBucket.get(bucketEpoch);
    const bestRain10m = rain10m === null ? (existing ? existing.rain_10m_mm : null)
      : (existing && existing.rain_10m_mm !== null ? Math.max(existing.rain_10m_mm, rain10m) : rain10m);
    rainByBucket.set(bucketEpoch, {
      rain_day_mm: point.daily_total_mm,
      rain_day_complete: point.complete,
      rain_10m_mm: bestRain10m
    });
  }

  return (aggregate.results || []).map(row => {
    const temperature = asNumber(row.temperature_c);
    const humidity = asNumber(row.humidity_percent);
    const wind = asNumber(row.wind_speed_kmh);
    const rain = rainByBucket.get(Number(row.bucket_epoch));
    return {
      bucket_utc: new Date(Number(row.bucket_epoch) * 1000).toISOString(),
      temperature_c: round(temperature, 1),
      wet_bulb_c: wetBulbC(temperature, humidity),
      humidity_percent: round(humidity, 1),
      pressure_hpa: round(asNumber(row.pressure_hpa), 1),
      wind_speed_kmh: round(wind, 1),
      wind_direction: round(asNumber(row.wind_direction), 0),
      rain_1h_mm: round(asNumber(row.rain_1h_mm), 1),
      rain_10m_mm: round(asNumber(row.rain_10m_mm) ?? (rain ? rain.rain_10m_mm : null), 1),
      rain_6h_mm: round(asNumber(row.rain_6h_mm), 1),
      rain_12h_mm: round(asNumber(row.rain_12h_mm), 1),
      rain_24h_mm: round(asNumber(row.rain_24h_mm), 1),
      rain_00_now_mm: round(asNumber(row.rain_00_now_mm), 1),
      rain_day_mm: rain ? rain.rain_day_mm : null,
      rain_day_complete: Boolean(rain && rain.rain_day_complete),
      feels_like_c: feelsLike(temperature, humidity, wind),
      wind_chill_c: windChillC(temperature, wind),
      heat_index_c: heatIndexC(temperature, humidity),
      sample_count: Number(row.sample_count || 0),
      latest_fetched_at_utc: row.latest_fetched_at_utc || null
    };
  });
}

async function getHistory(env, stationKey, hours) {
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const { results } = await env.STATIONS_DB.prepare(
    "SELECT station_id, station_name, observed_at_utc, observed_at_utc AS source_observed_at_utc, fetched_at_utc, temperature_c, humidity_percent, pressure_hpa, wind_speed_kmh, wind_direction, rain_1h_mm, rain_10m_mm, rain_6h_mm, rain_12h_mm, rain_24h_mm, rain_00_now_mm, feels_like_c, is_stale FROM station_poll_history WHERE station_key = ? AND fetched_at_utc >= ? AND is_stale = 0 ORDER BY fetched_at_utc ASC LIMIT 20000"
  ).bind(stationKey, since).all();
  // Archived feels_like_c values were written with older formulas; recompute from the raw readings.
  return (results || []).map(row => ({ ...row,
    feels_like_c: feelsLike(asNumber(row.temperature_c), asNumber(row.humidity_percent), asNumber(row.wind_speed_kmh)) ?? row.feels_like_c }));
}
function feelsRange(samples) {
  const values = samples.map(s => s.feels_like_c).filter(v => Number.isFinite(v));
  if (!values.length) return { min: null, max: null };
  return { min: round(Math.min(...values), 1), max: round(Math.max(...values), 1) };
}
// Per-room WebSocket fan-out for event-driven indoor sensor updates.
export class IndoorEvents {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/publish") {
      let payload;
      try { payload = await request.json(); }
      catch (_) { return new Response("Invalid JSON", { status: 400 }); }
      const message = JSON.stringify({ type: "indoor:update", ...payload });
      let delivered = 0;
      for (const socket of this.ctx.getWebSockets()) {
        try { socket.send(message); delivered++; }
        catch (_) { try { socket.close(1011, "send failed"); } catch (_) {} }
      }
      return Response.json({ ok: true, delivered });
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("WebSocket upgrade required", { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    // Clients do not need to send application messages.
  }
  webSocketClose(socket) {
    try { socket.close(); } catch (_) {}
  }
  webSocketError(socket) {
    try { socket.close(1011, "socket error"); } catch (_) {}
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return json({ ok: true });
    const url = new URL(request.url);
    const path = url.pathname;

    const climateMonthMatch = path.match(/^\/api\/climate\/month\/(canakci|eyupsultan)$/);
    if (climateMonthMatch) {
      const yearValue = url.searchParams.get("year");
      const monthValue = url.searchParams.get("month");
      if ((yearValue === null) !== (monthValue === null)) {
        return json({ ok: false, error: "Both year and month are required for historical month selection" }, 400);
      }
      if (yearValue !== null && (!/^\d{4}$/.test(yearValue) || !/^\d{1,2}$/.test(monthValue))) {
        return json({ ok: false, error: "Invalid year/month query parameters" }, 400);
      }
      try {
        const stationKey = climateMonthMatch[1];
        if (yearValue !== null) {
          const year = Number(yearValue);
          const month = Number(monthValue);
          const requestedPeriod = resolveLocalMonthWindow(year, month);
          if (!requestedPeriod.isCurrentMonth) {
            const snapshot = await createMonthlyClimateSnapshot(
              env, stationKey, year, month, { createdBy: "historical-backfill" }
            );
            return json(snapshot);
          }
        }
        const data = await getCurrentMonthClimate(
          env,
          stationKey,
          yearValue === null ? null : Number(yearValue),
          monthValue === null ? null : Number(monthValue)
        );
        return json(data);
      } catch (error) {
        const message = String(error && error.message || error);
        const status = /invalid|future|outside the retained/i.test(message) ? 400 : 503;
        return json({ ok: false, error: message }, status);
      }
    }

    if (path === "/api/stations" || path === "/stations") {
      const stations = [];
      for (const key of Object.keys(STATION_DEFS)) {
        const s = await getCurrent(env, key);
        if (s) stations.push(s);
      }
      return json({ ok: true, stations, updated_at_utc: new Date().toISOString() });
    }

    // Balkon: türetilmiş istasyon (sensör sıcaklık/nem + MGM Eyüpsultan diğer veriler). Salt okunur.
    if (path === "/api/stations/balkon" || path === "/balkon") {
      try {
        const [eyup, home, phonePressure] = await Promise.all([
          getCurrent(env, "eyupsultan"), getHomeCurrent(env, wetBulbC), safePhonePressureCurrent(env)
        ]);
        let feelsRange24 = null;
        if (eyup && home && home.has_data) {
          const day = buildBalkonHistory(await getHistory(env, "eyupsultan", 24), await getHomeHistory(env, 30), { feelsLike });
          feelsRange24 = feelsRange(day);
        }
        const station = buildBalkonCurrent(eyup, home, { feelsLike, feelsRange: feelsRange24, phonePressure });
        if (!station) return json({ ok: false, error: "Balkon verisi yok (sensör bağlı değil ya da henüz ölçüm yok)" }, 404);
        station.windy_last_delivery = home?.windy_last_delivery || null;
        station.windy_last_check = home?.windy_last_check || null;
        return json({ ok: true, station });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }

    const currentMatch = path.match(/^\/api\/stations\/(enka|eyupsultan|sisli|canakci)$/) || path.match(/^\/(enka|eyupsultan|sisli|canakci)$/);
    if (currentMatch) {
      const station = await getCurrent(env, currentMatch[1]);
      if (!station) return json({ ok: false, error: "İstasyon verisi yok" }, 404);
      return json({ ok: true, station });
    }

    const historyGraphMatch = path.match(/^\/api\/history-graph\/(enka|eyupsultan|sisli|canakci)$/);
    if (historyGraphMatch) {
      const requested = Number(url.searchParams.get("hours") || 24);
      const hours = Math.max(1, Math.min(MAX_HISTORY_HOURS, Number.isFinite(requested) ? requested : 24));
      const bucket = Number(url.searchParams.get("bucket") || 30);
      const samples = await getHistoryGraph(env, historyGraphMatch[1], hours, bucket);
      return json({
        ok: true,
        station_key: historyGraphMatch[1],
        hours,
        bucket_minutes: Math.max(10, Math.min(120, Number.isFinite(bucket) ? bucket : 30)),
        count: samples.length,
        samples,
        updated_at_utc: new Date().toISOString()
      });
    }

    if (path === "/api/history/balkon") {
      const requested = Number(url.searchParams.get("hours") || 72);
      const hours = Math.max(1, Math.min(MAX_HISTORY_HOURS, Number.isFinite(requested) ? requested : 72));
      try {
        const samples = buildBalkonHistory(await getHistory(env, "eyupsultan", hours), await getHomeHistory(env, hours + 2), {
          feelsLike, pressureSamples: await safePhonePressureHistory(env, hours + 2)
        });
        const feels = hours === 24 ? feelsRange(samples) : { min: null, max: null };
        return json({
          ok: true, station_key: "balkon", hours, count: samples.length,
          feels_like_24h_min_c: feels.min, feels_like_24h_max_c: feels.max,
          samples, updated_at_utc: new Date().toISOString()
        });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }

    const historyMatch = path.match(/^\/api\/history\/(enka|eyupsultan|sisli|canakci)$/);
    if (historyMatch) {
      const requested = Number(url.searchParams.get("hours") || 180);
      const hours = Math.max(1, Math.min(MAX_HISTORY_HOURS, Number.isFinite(requested) ? requested : 180));
      const samples = await getHistory(env, historyMatch[1], hours);
      const feels = hours === 24 ? feelsRange(samples) : { min: null, max: null };
      return json({
        ok: true,
        station_key: historyMatch[1],
        hours,
        count: samples.length,
        feels_like_24h_min_c: feels.min,
        feels_like_24h_max_c: feels.max,
        samples,
        updated_at_utc: new Date().toISOString()
      });
    }

    // Telegram ev botu: kendi tablosu, hata yalıtımlı; evin durumunu yalnızca CHAT_ID sohbetine yazar.
    if (path === "/api/home-bot/telegram") {
      if (request.method !== "POST") return json({ ok: false, error: "POST gerekli" }, 405);
      try {
        const result = await handleTelegramWebhook(env, request, { getStatusData: () => homeBotStatusData(env) });
        return json(result.body, result.status);
      } catch (error) {
        console.error("[HOME BOT] webhook failed:", error?.message || error);
        return json({ ok: true, error: "internal" }, 200);
      }
    }
    if (path === "/api/home-bot/poll") {
      if (request.method !== "POST") return json({ ok: false, error: "POST gerekli" }, 405);
      try {
        const result = await handlePhonePoll(env, request);
        return json(result.body, result.status);
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/home-bot/health") return json(await homeBotHealth(env));

    // Evin yerel yapay zekâsı: telefon soru kuyruğundan iş alır ve cevabı gönderir (home-ai.js).
    if (path === "/api/home-ai/next" || path === "/api/home-ai/result") {
      if (request.method !== "POST") return json({ ok: false, error: "POST gerekli" }, 405);
      try {
        const result = path === "/api/home-ai/next" ? await handleAiNext(env, request) : await handleAiResult(env, request);
        return json(result.body, result.status);
      } catch (error) {
        console.error("[HOME AI]", path, error?.message || error);
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/home-ai/health") return json(await homeAiHealth(env));

    // İç mekân sensörü (Xiaomi LYWSD03MMC, telefon köprüsü): kendi tablosu, hata yalıtımlı.
    if (path === "/api/indoor/events") {
      if (!env.INDOOR_EVENTS) return json({ ok: false, error: "Indoor events are not configured" }, 503);
      const id = env.INDOOR_EVENTS.idFromName("indoor-sensor");
      return env.INDOOR_EVENTS.get(id).fetch(request);
    }
    if (path === "/api/indoor/ingest") {
      if (request.method !== "POST") return json({ ok: false, error: "POST gerekli" }, 405);
      try {
        const result = await ingestIndoor(env, request);
        return json(result.body, result.status);
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    // Uydu testi (Sensör Köprüsü): telefonun ham GNSS ölçümü özeti; kendi tablosu, hata yalıtımlı.
    if (path === "/api/gnss/probe") {
      try {
        if (request.method === "POST") {
          const result = await ingestGnssProbe(env, request);
          return json(result.body, result.status);
        }
        const probes = await getGnssProbes(env, url.searchParams.get("limit"));
        if (!probes.length) return json({ ok: false, error: "Henüz uydu testi yok", probes: [] }, 404);
        return json({ ok: true, probes, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    // Uydu ölçümü (ISTA, IGS İstanbul): Actions'ta hesaplanan ZTD/VTEC; kendi tabloları, hata yalıtımlı.
    if (path === "/api/gnss/ista") {
      try {
        if (request.method === "POST") {
          const result = await ingestGnssIsta(env, request);
          return json(result.body, result.status);
        }
        const data = await getGnssIsta(env, url.searchParams.get("hours"));
        return json({ ok: true, ...data, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    // Telefon barometresi (İç Sensör uygulaması): kendi tablosu, hata yalıtımlı; Balkon basıncını besler.
    if (path === "/api/pressure/ingest") {
      if (request.method !== "POST") return json({ ok: false, error: "POST gerekli" }, 405);
      try {
        const result = await ingestPhonePressure(env, request);
        return json(result.body, result.status);
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/pressure" || path === "/pressure") {
      try {
        const phone = await getPhonePressureCurrent(env);
        if (!phone.has_data) return json({ ok: false, ...phone, error: "Henüz telefon basıncı yok" }, 404);
        return json({ ok: true, pressure: phone, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/indoor" || path === "/indoor") {
      try {
        const indoor = await getIndoorCurrent(env);
        if (!indoor.has_data) return json({ ok: false, ...indoor, error: "Henüz iç mekân verisi yok" }, 404);
        return json({ ok: true, station: indoor, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/indoor/history") {
      const requested = Number(url.searchParams.get("hours") || 24);
      const hours = Math.max(1, Math.min(MAX_HISTORY_HOURS, Number.isFinite(requested) ? requested : 24));
      const bucket = url.searchParams.get("bucket");
      try {
        if (bucket) {
          if (!isIndoorBucket(bucket)) return json({ ok: false, error: "bucket: hour, day, week veya month olmalı" }, 400);
          const buckets = await getIndoorSummary(env, hours, bucket);
          return json({ ok: true, hours, bucket, count: buckets.length, buckets, updated_at_utc: new Date().toISOString() });
        }
        const samples = await getIndoorHistory(env, hours);
        return json({ ok: true, hours, count: samples.length, samples, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }

    // Ev istasyonu (Tuya sensörü): STATION_DEFS/collectAll'dan bağımsız, hata yalıtımlı.
    if (path === "/api/home" || path === "/home") {
      try {
        const home = await getHomeCurrent(env, wetBulbC);
        if (!home.configured) return json({ ok: false, configured: false, error: "Ev istasyonu yapılandırılmadı" }, 404);
        if (!home.has_data) return json({ ok: false, ...home, error: "Henüz ev sensörü verisi yok" }, 404);
        return json({ ok: true, station: home, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/home/flat") {
      try {
        const flat = homeFlatPayload(await getHomeCurrent(env, wetBulbC));
        if (!flat) return json({ ok: false, error: "Henüz ev sensörü verisi yok" }, 404);
        return json(flat);
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/home/history") {
      const requested = Number(url.searchParams.get("hours") || 24);
      const hours = Math.max(1, Math.min(MAX_HISTORY_HOURS, Number.isFinite(requested) ? requested : 24));
      try {
        const samples = await getHomeHistory(env, hours);
        return json({ ok: true, hours, count: samples.length, samples, updated_at_utc: new Date().toISOString() });
      } catch (error) {
        return json({ ok: false, error: String(error && error.message || error) }, 503);
      }
    }
    if (path === "/api/home/collect") {
      const result = await collectHomeSensor(env, "manual", { force: true });
      return json({ ok: result.ok, result, collected_at_utc: new Date().toISOString() }, result.ok ? 200 : (result.configured === false ? 404 : 502));
    }

    if (path === "/api/health" || path === "/health") {
      const rows = [];
      for (const key of Object.keys(STATION_DEFS)) {
        const [row, diagnostic] = await Promise.all([
          env.STATIONS_DB.prepare(
            "SELECT station_key, status, last_success_utc, last_attempt_utc, last_error, observed_at_utc FROM station_current WHERE station_key = ?"
          ).bind(key).first(),
          env.STATIONS_DB.prepare(
            "SELECT last_attempt_utc, last_success_utc, last_error, last_trigger_source, collection_duration_ms FROM station_collection_diagnostics WHERE station_key = ?"
          ).bind(key).first()
        ]);
        let failures = { failures_24h: null, last_failures: [] };
        try {
          const since = new Date(Date.now() - 86400000).toISOString();
          const [count, recent] = await Promise.all([
            env.STATIONS_DB.prepare("SELECT COUNT(*) AS n FROM station_collection_failures WHERE station_key = ? AND attempted_at_utc >= ?").bind(key, since).first(),
            env.STATIONS_DB.prepare("SELECT attempted_at_utc, trigger_source, error, duration_ms FROM station_collection_failures WHERE station_key = ? ORDER BY id DESC LIMIT 5").bind(key).all()
          ]);
          failures = { failures_24h: count ? count.n : 0, last_failures: (recent && recent.results) || [] };
        } catch (_) { /* tablo henüz yok */ }
        const lastError = diagnostic && diagnostic.last_error || row && row.last_error || null;
        rows.push({
          key,
          status: row && row.status || "unknown",
          collection_status: lastError ? "error" : diagnostic && diagnostic.last_success_utc ? "ok" : "unknown",
          last_success_utc: diagnostic && diagnostic.last_success_utc || row && row.last_success_utc || null,
          last_attempt_utc: diagnostic && diagnostic.last_attempt_utc || row && row.last_attempt_utc || null,
          last_error: lastError,
          last_trigger_source: diagnostic && diagnostic.last_trigger_source || null,
          collection_duration_ms: diagnostic && diagnostic.collection_duration_ms != null ? diagnostic.collection_duration_ms : null,
          failures_24h: failures.failures_24h,
          last_failures: failures.last_failures,
          observed_at_utc: row && row.observed_at_utc || null
        });
      }
      return json({ ok: true, storage: "D1", stations: rows, updated_at_utc: new Date().toISOString() });
    }

    const singleCollectMatch = path.match(/^\/(?:api\/)?collect\/(enka|eyupsultan|sisli|canakci)$/);
    if (singleCollectMatch) {
      const result = await collectOne(env, singleCollectMatch[1], url.searchParams.get("source") || "manual");
      return json({
        ok: result.ok,
        station_key: singleCollectMatch[1],
        result,
        collected_at_utc: new Date().toISOString()
      }, result.ok ? 200 : 502);
    }

    if (path === "/collect" || path === "/api/collect") {
      const results = await collectAll(env, "manual");
      const failures = Object.entries(results).filter(([, result]) => !result.ok);
      return json({
        ok: failures.length === 0,
        results,
        failed_stations: failures.map(([key]) => key),
        collected_at_utc: new Date().toISOString()
      }, failures.length ? 502 : 200);
    }

    return json({ ok: false, error: "Not found" }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await collectAll(env, "cron").catch(error => {
        console.error("[SCHEDULED COLLECTION]", error && error.message || error);
      });

      // Ev sensörü 2 dakikada bir; hatası yukarıdaki istasyon toplamayı asla etkilemez.
      if (shouldPollNow(event.scheduledTime)) {
        await collectHomeSensor(env, "cron").catch(error => {
          console.error("[HOME SENSOR SCHEDULED]", error && error.message || error);
        });
      }

      // Evdeki telefonun cevaplamadığı soruları kapat; hatası diğer işleri etkilemez.
      await expireAiJobs(env).catch(error => {
        console.error("[HOME AI EXPIRE]", error && error.message || error);
      });

      if (event.cron !== MONTH_END_SNAPSHOT_CRON) return;
      const target = getLocalMonthSnapshotTarget(event.scheduledTime);
      if (!target) return;

      for (const stationKey of ["eyupsultan", "canakci"]) {
        try {
          const snapshot = await createMonthlyClimateSnapshot(
            env,
            stationKey,
            target.year,
            target.month,
            {
              createdBy: "month-end-cron",
              scheduledTimeUtc: new Date(event.scheduledTime).toISOString()
            }
          );
          console.log("[MONTHLY CLIMATE SNAPSHOT] saved",
            stationKey, target.year, target.month,
            snapshot.snapshot?.period_end_local,
            snapshot.snapshot?.captured_at_utc);
        } catch (error) {
          console.error("[MONTHLY CLIMATE SNAPSHOT]", stationKey, target.year, target.month,
            error && error.message || error);
        }
      }
    })());
  }
};
