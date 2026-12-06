import { feelsLike } from "./feels-like.js";
import jpeg from "jpeg-js";

export const ENKA_CAMERA_URL = "https://w.enka.com/camhd/cam1/c.jpg";
export const KNOTS_TO_KMH = 1.852;
const CARDINALS = new Set([
  "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
  "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"
]);

export function knotsToKmh(knots) {
  const n = Number(knots);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * KNOTS_TO_KMH * 10) / 10;
}

export function shouldUseCameraFallback(observation, staleAfterMinutes = 20) {
  if (!observation) return true;
  if (observation.is_stale === true || observation.status === "stale") return true;
  if (observation.temperature_2m_c == null || observation.observed_at_utc == null) return true;
  const age = Number(observation.age_minutes);
  if (!Number.isFinite(age) || age > staleAfterMinutes || age < -5) return true;
  return false;
}

/**
 * The camera overlay is read with OCR, which can misread digits or hand back a
 * different field (e.g. the wind speed as the temperature). Before it may
 * replace a WeatherLink observation, it has to be newer and physically
 * consistent with it. Tolerances grow with the time gap between the two.
 */
export function cameraConsistencyProblem(camera, reference) {
  if (!camera) return "kamera ölçümü yok";
  const t = Number(camera.temperature_2m_c);
  const h = Number(camera.humidity_percent);
  const p = Number(camera.station_pressure_hpa);
  if (!Number.isFinite(t) || t < -40 || t > 50) return "sıcaklık aralık dışı: " + camera.temperature_2m_c;
  if (!Number.isFinite(h) || h < 5 || h > 100) return "nem aralık dışı: " + camera.humidity_percent;
  if (!Number.isFinite(p) || p < 900 || p > 1080) return "basınç aralık dışı: " + camera.station_pressure_hpa;
  if (camera.ocr_engine === "ai" && !reference) return "AI-OCR okuması doğrulanabilecek bir referans olmadan kullanılmaz";
  if (camera.ocr_agreement != null && Number(camera.ocr_runner_up) >= Number(camera.ocr_agreement)) return "OCR oyları belirsiz (" + camera.ocr_agreement + " / " + camera.ocr_runner_up + ")";
  if (!reference) {
    if (camera.ocr_engine === "pixel" && Number(camera.ocr_agreement || 0) < 2) return "tek bir OCR denemesi referanssız kabul edilmez";
    return null;
  }
  const camMs = Date.parse(camera.observed_at_utc);
  const refMs = Date.parse(reference.observed_at_utc);
  if (!Number.isFinite(camMs)) return "kamera zaman damgası geçersiz";
  if (Number.isFinite(refMs)) {
    if (camMs <= refMs) return "kamera ölçümü WeatherLink'ten daha yeni değil";
    const gapHours = Math.min((camMs - refMs) / 3600000, 6);
    const checks = [
      ["sıcaklık", t, Number(reference.temperature_2m_c), 1.5 + 1.0 * gapHours],
      ["nem", h, Number(reference.humidity_percent), 10 + 5 * gapHours],
      ["basınç", p, Number(reference.station_pressure_hpa), 2 + 1.0 * gapHours]
    ];
    for (const [name, a, b, tolerance] of checks) {
      if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > tolerance) {
        return name + " WeatherLink ile tutarsız: kamera " + a + " / WeatherLink " + b;
      }
    }
  }
  return null;
}

function holes(bits) {
  const height = bits.length;
  const width = height ? bits[0].length : 0;
  if (!height || !width) return 0;
  const seen = bits.map(() => Array(width).fill(false));
  const queue = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height || seen[y][x] || bits[y][x]) return;
    seen[y][x] = true;
    queue.push([x, y]);
  };
  for (let x = 0; x < width; x += 1) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y += 1) { push(0, y); push(width - 1, y); }
  while (queue.length) {
    const [x, y] = queue.pop();
    push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
  }
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (bits[y][x] || seen[y][x]) continue;
      count += 1;
      const fill = [[x, y]];
      seen[y][x] = true;
      while (fill.length) {
        const [cx, cy] = fill.pop();
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || bits[ny][nx] || seen[ny][nx]) continue;
          seen[ny][nx] = true;
          fill.push([nx, ny]);
        }
      }
    }
  }
  return count;
}

function density(bits, y0, y1, x0, x1) {
  const height = bits.length;
  const width = height ? bits[0].length : 0;
  y0 = Math.max(0, Math.min(height, y0));
  y1 = Math.max(0, Math.min(height, y1));
  x0 = Math.max(0, Math.min(width, x0));
  x1 = Math.max(0, Math.min(width, x1));
  if (y1 <= y0 || x1 <= x0) return 0;
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) { n += 1; sum += bits[y][x]; }
  }
  return sum / n;
}

function classifyGlyph(bits) {
  const height = bits.length;
  const width = height ? bits[0].length : 0;
  if (!height || !width) return "";
  if (height <= 3 && width >= 4) return "-";
  if (width <= 3 && height >= 8) return ":";
  if (height <= 4 && width <= 4) return ".";
  const inkRows = [];
  bits.forEach((row, index) => { if (row.some(Boolean)) inkRows.push(index); });
  if (inkRows.length && inkRows[inkRows.length - 1] - inkRows[0] <= 3 && width <= 4) {
    return inkRows[0] > height * 0.55 ? "." : "°";
  }
  const holeCount = holes(bits);
  const aspect = width / Math.max(1, height);
  const top = density(bits, 0, Math.max(1, Math.floor(height / 3)), 0, width);
  const mid = density(bits, Math.floor(height / 3), Math.max(Math.floor(height / 3) + 1, Math.floor(2 * height / 3)), 0, width);
  const bot = density(bits, Math.floor(2 * height / 3), height, 0, width);
  const left = density(bits, 0, height, 0, Math.max(1, Math.floor(width / 3)));
  const right = density(bits, 0, height, Math.floor(2 * width / 3), width);
  const center = density(bits, Math.floor(height / 3), Math.floor(2 * height / 3), Math.floor(width / 3), Math.max(Math.floor(width / 3) + 1, Math.floor(2 * width / 3)));
  if (aspect < 0.5 && right > 0.7 && holeCount === 0 && width <= 8) return "1";
  if (right > left + 0.2 && bot > 0.35 && top < 0.42 && mid < 0.5) return "4";
  if (holeCount >= 2 && aspect < 0.85) return "8";
  if (holeCount === 1 && center < 0.15) return "0";
  if (holeCount === 1 && left > right + 0.04 && bot + 0.05 >= top) return "6";
  if (holeCount === 1 && center >= 0.15 && bot < mid - 0.02) return "9";
  if (holeCount === 0 && mid < 0.18 && bot > 0.35 && top > 0.3) return "2";
  if (holeCount === 0 && top > 0.38 && bot < 0.22 && mid < 0.28) return "7";
  if (holeCount === 0 && right > left + 0.2 && bot > 0.35 && top < 0.4) return "4";
  if (holeCount === 0 && left + 0.02 >= right && mid > 0.28 && top > 0.3 && bot > 0.25 && center > 0.15) return "5";
  if (holeCount === 0 && right > left + 0.08 && mid >= 0.16 && top > 0.25 && bot > 0.2) return "3";
  if (holeCount === 0 && aspect > 1.2) return "W";
  if (holeCount === 0 && aspect >= 0.65 && aspect <= 1.05 && top > 0.25 && bot > 0.25 && mid < 0.32) return "S";
  return "?";
}

function readRegion(luma, width, height, x0, y0, x1, y1, threshold = 190) {
  const bright = (x, y) => luma[y * width + x] > threshold;
  const rows = [];
  for (let y = y0; y < y1; y += 1) {
    let count = 0;
    for (let x = x0; x < x1; x += 1) if (bright(x, y)) count += 1;
    rows.push(count);
  }
  const bands = [];
  let open = false;
  let start = 0;
  rows.forEach((count, index) => {
    if (count >= 2 && !open) { open = true; start = index; }
    else if (count < 2 && open) {
      open = false;
      if (index - start >= 4) bands.push([y0 + start, y0 + index]);
    }
  });
  if (open && rows.length - start >= 4) bands.push([y0 + start, y0 + rows.length]);
  return bands.map(([top, bottom]) => {
    const chars = [];
    let run = false;
    let runStart = 0;
    const close = end => {
      if (end - runStart < 1) return;
      const ys = [];
      const xs = [];
      for (let y = top; y < bottom; y += 1) {
        for (let x = runStart; x < end; x += 1) if (bright(x, y)) { ys.push(y); xs.push(x); }
      }
      if (!ys.length) return;
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const bits = [];
      let ink = 0;
      for (let y = minY; y <= maxY; y += 1) {
        const row = [];
        for (let x = minX; x <= maxX; x += 1) {
          const on = bright(x, y) ? 1 : 0;
          ink += on;
          row.push(on);
        }
        bits.push(row);
      }
      if (ink < 3) return;
      chars.push(classifyGlyph(bits));
    };
    for (let x = x0; x < x1; x += 1) {
      let count = 0;
      for (let y = top; y < bottom; y += 1) if (bright(x, y)) count += 1;
      if (count >= 1 && !run) { run = true; runStart = x; }
      else if (count < 1 && run) { run = false; close(x); }
    }
    if (run) close(x1);
    return chars.join("");
  });
}

function firstNumber(text, pattern) {
  const match = String(text || "").match(pattern);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function directionFrom(text) {
  const letters = String(text || "").replace(/[^NSEW]/g, "");
  for (let size = Math.min(3, letters.length); size >= 1; size -= 1) {
    const candidate = letters.slice(-size);
    if (CARDINALS.has(candidate)) return candidate;
  }
  return null;
}

export function parseCameraOverlayText(metricLines, timeText) {
  const lines = Array.isArray(metricLines) ? metricLines : [];
  const metricsText = lines.join(" | ");

  // Do not depend on the overlay being segmented into exactly four OCR lines.
  // Camera compression/exposure can merge or split glyph bands, so parse the
  // measurements from the complete metric region as well.
  const temperature = firstNumber(lines[0], /(-?\d{1,2}[.,]\d)/)
    ?? firstNumber(metricsText, /(?<![\d.,])(-?\d{1,2}[.,]\d)(?![\d])/)
    ?? (() => {
      const m = metricsText.match(/(?:^|\s)(-?\d{2})(?=\s*(?:S|N|E|W|°|C|$))/i);
      return m ? Number(m[1]) / 10 : null;
    })();
  const humidityMatch = metricsText.match(/(\d{1,3})\s*%/);
  const humidity = humidityMatch ? Number(humidityMatch[1]) : firstNumber(lines[1], /(\d{1,3})/);
  const pressureCandidates = [...metricsText.matchAll(/(\d{3,4}[.,]\d)/g)]
    .map(m => Number(m[1].replace(",", ".")))
    .filter(v => v >= 900 && v <= 1100);
  const pressure = pressureCandidates[0] ?? firstNumber(lines[2], /(\d{3,4}[.,]\d)/);
  const windLine = String(lines[3] || "");
  const windMatch = windLine.match(/(\d{1,2}[.,]\d)/);
  const windKnots = windMatch
    ? Number(windMatch[1].replace(",", "."))
    : (() => {
        const candidates = [...metricsText.matchAll(/(\d{1,2}[.,]\d)\s*(?:kt|kts|knots)/ig)];
        return candidates.length ? Number(candidates[0][1].replace(",", ".")) : null;
      })();
  const windDirection = directionFrom(
    windLine.replace(/^.*?(\d{1,2}[.,]\d)/, "") || metricsText
  ) || directionFrom(metricsText);

  const normalizedTime = String(timeText || "")
    .replace(/[Oo]/g, "0")
    .replace(/[Il]/g, "1")
    .replace(/\s+/g, " ")
    .trim();
  const stamp = normalizedTime.match(/(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})\s*(\d{1,2})[:.](\d{2})[:.](\d{2})/)
    || normalizedTime.match(/(\d{2})(\d{2})(\d{4})\s*(\d{2})[:.](\d{2})[:.](\d{2})/)
    || normalizedTime.match(/(\d{2})(\d{2})(\d{4})(\d{2})(\d{2})(\d{2})/)
    || normalizedTime.match(/(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);

  if (temperature == null || humidity == null || pressure == null || windKnots == null || !stamp) return null;
  if (temperature < -40 || temperature > 50) return null;
  if (humidity < 0 || humidity > 100) return null;
  if (pressure < 900 || pressure > 1100) return null;
  if (windKnots < 0 || windKnots > 80) return null;

  const day = Number(stamp[1]);
  const month = Number(stamp[2]);
  let year = Number(stamp[3]);
  if (year < 100) year += 2000;
  const hour = Number(stamp[4]);
  const minute = Number(stamp[5]);
  const second = Number(stamp[6]);
  if (year < 2020 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const observedAt = new Date(Date.UTC(year, month - 1, day, hour, minute, second) - 3 * 60 * 60 * 1000);
  if (!Number.isFinite(observedAt.getTime())) return null;

  return {
    temperature_c: temperature,
    humidity_percent: humidity,
    pressure_hpa: pressure,
    wind_knots: windKnots,
    wind_direction_cardinal: windDirection,
    observed_at_utc: observedAt.toISOString()
  };
}
export async function recognizeCameraOverlayWithAI(jpegBytes, ai) {
  if (!ai || typeof ai.run !== "function") return null;
  try {
    const result = await ai.run("@cf/llava-hf/llava-1.5-7b-hf", {
      image: Array.from(jpegBytes),
      prompt: "Read ONLY the white weather-station overlay in this image. First locate the overlay, then transcribe these five fields. Return ONLY one line in this exact format: TEMP=14.9; RH=72; PRESS=1018.4; WIND=5.2kt NE; TIME=11-11-2026 18:05:00. Replace every example with the actual visible value. If a field is not clearly readable, return UNKNOWN for that field. Do not infer, calculate, or guess. Use decimal point and one decimal place for TEMP, PRESS and WIND."
    });
    const text = String(result?.response || result?.description || result || "");
    const temp = text.match(/TEMP\s*=\s*(-?\d+(?:[.,]\d+)?)/i);
    const rh = text.match(/RH\s*=\s*(\d{1,3})/i);
    const press = text.match(/PRESS\s*=\s*(\d{3,4}(?:[.,]\d+)?)/i);
    const wind = text.match(/WIND\s*=\s*(\d+(?:[.,]\d+)?)\s*(?:kt|kts|knots)\s*([NSEW]{1,3})/i);
    const time = text.match(/TIME\s*=\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\s+\d{1,2}:\d{2}:\d{2})/i);
    if (!temp || !rh || !press || !wind || !time) return null;
    const parsed = parseCameraOverlayText([temp[1], rh[1] + "%", press[1], wind[1] + " " + wind[2]], time[1]);
    if (!parsed) return null;
    console.log("[ENKA CAMERA AI OCR SUCCESS] " + text.slice(0, 300));
    return { ...parsed, ocr_agreement: 1, ocr_runner_up: 0, ocr_engine: "ai" };
  } catch (error) {
    console.warn("[ENKA CAMERA AI OCR] " + (error?.message || error));
    return null;
  }
}
export function recognizeCameraOverlay(jpegBytes) {
  const decoded = jpeg.decode(jpegBytes, { useTArray: true, formatAsRGBA: true });
  const { width, height, data } = decoded;
  const luma = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
    luma[i] = (data[p] + data[p + 1] + data[p + 2]) / 3;
  }

  // The ENKA camera overlay is a real image rather than a text endpoint.
  // Use several luminance thresholds so compression, glare and night/day
  // exposure changes do not make the backup OCR fail on a single threshold.
  const thresholds = [120, 135, 150, 160, 175, 190, 205, 220, 235, 245];
  const metricRegions = [
    [0.72, 0.70, 1.00, 0.99],
    [0.76, 0.68, 1.00, 0.99],
    [0.68, 0.72, 1.00, 0.99],
    [0.55, 0.65, 1.00, 0.99]
  ];
  const timeRegions = [
    [0.00, 0.72, 0.72, 0.99],
    [0.20, 0.68, 0.90, 0.99],
    [0.00, 0.55, 1.00, 0.99]
  ];
  let lastMetrics = [];
  let lastTimeText = "";
  // Consensus voting: the first parseable reading is not trusted on its own.
  // Every threshold x region combination votes for the (temp, rh, pressure,
  // wind) tuple it reads; the most frequent tuple wins. Scanning stops early
  // once a tuple has enough agreeing votes, so the common case stays cheap.
  const EARLY_EXIT_VOTES = 3;
  const votes = new Map();
  const region = (r, threshold) => readRegion(
    luma, width, height,
    Math.floor(width * r[0]), Math.floor(height * r[1]),
    Math.floor(width * r[2]), Math.floor(height * r[3]),
    threshold
  );

  scan:
  for (const threshold of thresholds) {
    const timeTexts = timeRegions.map(tr => region(tr, threshold).join(" "));
    for (const mr of metricRegions) {
      const metrics = region(mr, threshold);
      lastMetrics = metrics;
      for (const timeText of timeTexts) {
        lastTimeText = timeText;
        const reading = parseCameraOverlayText(metrics, timeText);
        if (!reading) continue;
        const key = [
          reading.temperature_c, reading.humidity_percent, reading.pressure_hpa,
          reading.wind_knots, reading.wind_direction_cardinal
        ].join("|");
        const entry = votes.get(key) || {
          reading: { ...reading, metric_lines: metrics, time_text: timeText, ocr_threshold: threshold },
          count: 0
        };
        entry.count += 1;
        votes.set(key, entry);
        if (entry.count >= EARLY_EXIT_VOTES) break scan;
        break; // one vote per metric region and threshold
      }
    }
  }

  if (votes.size) {
    const ranked = [...votes.values()].sort((a, b) => b.count - a.count);
    return {
      ...ranked[0].reading,
      ocr_agreement: ranked[0].count,
      ocr_runner_up: ranked[1] ? ranked[1].count : 0,
      ocr_engine: "pixel"
    };
  }

  const error = new Error(
    "ENKA kamera OCR yazısı okunamadı: " +
    lastMetrics.join(" / ") +
    " | " +
    lastTimeText
  );
  error.metric_lines = lastMetrics;
  error.time_text = lastTimeText;
  throw error;
}

function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}

function wetBulbC(tempC, humidityPercent) {
  if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
      tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
  if (humidityPercent === 100) return Math.round(tempC * 10) / 10;
  const rh = Math.min(humidityPercent, 99);
  const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(tempC + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
    - 4.686035;
  return Number.isFinite(value) ? Math.round(Math.min(tempC, value) * 10) / 10 : null;
}

export function observationFromCameraReading(reading, staleAfterMinutes = 20, now = Date.now()) {
  if (!reading) return null;
  const windKmh = knotsToKmh(reading.wind_knots);
  const observed = Date.parse(reading.observed_at_utc);
  const age = Number.isFinite(observed) ? Math.max(0, (now - observed) / 60000) : null;
  const fresh = age !== null && age <= staleAfterMinutes && age >= -5;
  return {
    station_id: "ENKA-BALMUMCU-WEATHERLINK",
    station_name: "ENKA Balmumcu",
    source: "ENKA · OCR",
    source_url: ENKA_CAMERA_URL,
    observed_at_utc: reading.observed_at_utc,
    fetched_at_utc: new Date(now).toISOString(),
    age_minutes: age === null ? null : round1(age),
    status: fresh ? "live" : "stale",
    is_stale: !fresh,
    temperature_2m_c: round1(reading.temperature_c),
    humidity_percent: round1(reading.humidity_percent),
    station_pressure_hpa: round1(reading.pressure_hpa),
    actual_station_pressure_hpa: round1(reading.pressure_hpa),
    wind_speed_10m_kmh: windKmh,
    wind_speed_10m_knots: round1(reading.wind_knots),
    wind_direction_cardinal: reading.wind_direction_cardinal,
    wind_direction_degrees: null,
    wind_direction_tr: null,
    wet_bulb_c: wetBulbC(reading.temperature_c, reading.humidity_percent),
    feels_like_c: feelsLike(reading.temperature_c, reading.humidity_percent, windKmh),
    precipitation_1h_mm: null,
    precipitation_10m_mm: null,
    precipitation_6h_mm: null,
    precipitation_12h_mm: null,
    precipitation_24h_mm: null,
    precipitation_daily_mm: null,
    precipitation_source: null,
    observation_method: "enka-camera-overlay",
    ocr_engine: reading.ocr_engine || null,
    ocr_agreement: reading.ocr_agreement ?? null,
    ocr_runner_up: reading.ocr_runner_up ?? null
  };
}


