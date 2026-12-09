// "5 günlük sıcaklık": one line per day with the lowest / highest temperature and the sky.
// Temperatures and precipitation come from the ECMWF package already loaded by home-app.js
// (today's range also includes the readings of the selected station). Cloud cover comes from the
// ECMWF IFS hourly forecast on Open-Meteo, averaged over 06–18 (Istanbul time).
(function (root) {
  "use strict";
  const DAY_NAMES = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
  const RAIN_DAY_MM = 1;      // below this a rainy day still reads as its sky
  const SNOW_DAY_MM = 0.5;    // same low bar as the snow warning (sea-effect snow is light)
  const CLOUDY_PCT = 70, PARTLY_PCT = 30; // same split as Basit Hava
  // Wind is written for every day that has steps above WIND_MIN_KMH. Direction names are the ones the
  // repo already uses (shared/tomorrow-local-wind.js sectors; compass names of home-app.js windDirectionTr).
  const WIND_MIN_KMH = 8.5;
  const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const COMPASS_TR = {
    N: "Kuzey", NNE: "Kuzey-kuzeydoğu", NE: "Kuzeydoğu", ENE: "Doğu-kuzeydoğu",
    E: "Doğu", ESE: "Doğu-güneydoğu", SE: "Güneydoğu", SSE: "Güney-güneydoğu",
    S: "Güney", SSW: "Güney-güneybatı", SW: "Güneybatı", WSW: "Batı-güneybatı",
    W: "Batı", WNW: "Batı-kuzeybatı", NW: "Kuzeybatı", NNW: "Kuzey-kuzeybatı",
  };
  // Named local winds: lodos S+SW, karayel WNW+NW, poyraz NE+ENE; anything else uses its compass name.
  function windGroup(directionDeg) {
    const d = ((Number(directionDeg) % 360) + 360) % 360;
    if (!Number.isFinite(d)) return null;
    if (d >= 157.5 && d < 247.5) return { id: "lodos", label: "Lodos" };
    if (d >= 281.25 && d < 337.5) return { id: "karayel", label: "Karayel" };
    if (d >= 22.5 && d < 78.75) return { id: "poyraz", label: "Poyraz" };
    const compass = COMPASS[Math.round(d / 22.5) % 16];
    return { id: compass, label: COMPASS_TR[compass] + " rüzgârı" };
  }
  // Dominant wind of one Istanbul day among steps above WIND_MIN_KMH: most steps, then strongest.
  function dayWind(points, key) {
    const groups = {};
    for (const p of points || []) {
      if (String(p.valid_time_istanbul || "").slice(0, 10) !== key) continue;
      const speed = num(p.wind_speed_10m_kmh), dir = num(p.wind_direction_10m_deg);
      if (speed === null || dir === null || speed <= WIND_MIN_KMH) continue;
      const group = windGroup(dir);
      if (!group) continue;
      const entry = groups[group.id] || (groups[group.id] = { id: group.id, label: group.label, count: 0, max: 0 });
      entry.count++;
      if (speed > entry.max) entry.max = speed;
    }
    const ranked = Object.values(groups).sort((a, b) => b.count - a.count || b.max - a.max);
    return ranked[0] || null;
  }

  const finite = v => typeof v === "number" && Number.isFinite(v);
  const num = v => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
  const WORDS = {
    sunny: { text: "Güneşli", icon: "☀️" },
    partly: { text: "Parçalı bulutlu", icon: "⛅" },
    cloudy: { text: "Kapalı", icon: "☁️" },
    rain: { text: "Yağmurlu", icon: "🌧️" },
    snow: { text: "Karlı", icon: "❄️" },
    mixed: { text: "Karla karışık yağmurlu", icon: "🌨️" },
  };

  function dateKey(ms, tz) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
    const part = type => parts.find(p => p.type === type).value;
    return part("year") + "-" + part("month") + "-" + part("day");
  }
  function addDays(key, n) {
    const d = new Date(key + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayName(key) { return DAY_NAMES[new Date(key + "T12:00:00Z").getUTCDay()]; }

  // Observed extremes of one Istanbul calendar day from station samples.
  function observedRange(samples, key) {
    let lo = null, hi = null;
    for (const s of samples || []) {
      const t = Date.parse(s.fetched_at_utc || s.observed_at_utc || s.logged_at_utc || "");
      const v = num(s.temperature_2m_c);
      if (!Number.isFinite(t) || v === null || dateKey(t) !== key) continue;
      if (lo === null || v < lo) lo = v;
      if (hi === null || v > hi) hi = v;
    }
    return { lo, hi };
  }

  // Wet kind of a day from its ECMWF steps: "snow" / "mixed" / "rain" / null.
  // classify(mm, tempC, humidity) -> "rain" | "snow" | "mixed" | anything else (dry / unknown).
  function wetKind(points, key, classify) {
    const total = { rain: 0, snow: 0, mixed: 0 };
    for (const p of points || []) {
      const local = String(p.valid_time_istanbul || "").slice(0, 10);
      if (local !== key) continue;
      const mm = num(p.precipitation_interval_mm != null ? p.precipitation_interval_mm : p.precipitation_6h_mm);
      if (mm === null || mm < 0.2) continue;
      const kind = classify(mm, num(p.temperature_2m_c), num(p.humidity_2m_percent));
      if (kind in total) total[kind] += mm;
    }
    const frozen = total.snow + total.mixed;
    const all = frozen + total.rain;
    if (frozen >= SNOW_DAY_MM) {
      // Mostly snow -> snow; some sleet or rain mixed in -> sleet.
      return { kind: total.snow >= total.mixed + total.rain ? "snow" : "mixed", mm: all };
    }
    if (total.rain >= RAIN_DAY_MM) return { kind: "rain", mm: all };
    return { kind: null, mm: all };
  }

  function skyKind(cloudPct) {
    if (!finite(cloudPct)) return null;
    return cloudPct >= CLOUDY_PCT ? "cloudy" : cloudPct >= PARTLY_PCT ? "partly" : "sunny";
  }

  // daily: ECMWF daily_summary items; points: ECMWF forecast steps; cloud: { "YYYY-MM-DD": percent }.
  function buildLines(options) {
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const classify = options.classify || (() => "rain");
    const today = dateKey(now);
    const lines = [];
    for (let offset = 0; offset < 5; offset++) {
      const key = addDays(today, offset);
      const item = (options.daily || []).find(d => d && d.date_istanbul === key);
      if (!item || !finite(item.temperature_min_c) || !finite(item.temperature_max_c)) continue;
      let lo = item.temperature_min_c, hi = item.temperature_max_c;
      if (offset === 0) {
        const seen = observedRange(options.observed, key);
        if (seen.lo !== null) lo = Math.min(lo, seen.lo);
        if (seen.hi !== null) hi = Math.max(hi, seen.hi);
      }
      const wet = wetKind(options.points, key, classify);
      const sky = skyKind(options.cloud && options.cloud[key]);
      const kind = wet.kind || sky;
      const label = offset === 0 ? "Bugün (" + dayName(key) + ")" : offset === 1 ? "Yarın (" + dayName(key) + ")" : dayName(key);
      lines.push({ key, label, lo, hi, kind, mm: wet.kind ? wet.mm : null,
        text: kind ? WORDS[kind].text : null, icon: kind ? WORDS[kind].icon : "",
        wind: dayWind(options.points, key), windText: null });
    }
    // "Lodos geliyor" on the first day of a run, "Lodos sürüyor" while the same wind continues.
    lines.forEach((line, i) => {
      if (!line.wind) return;
      const previous = lines[i - 1];
      const continuing = previous && previous.wind && previous.wind.id === line.wind.id &&
        Date.parse(line.key + "T00:00:00Z") - Date.parse(previous.key + "T00:00:00Z") === 86400000;
      const verb = continuing ? "sürüyor" : (i === 0 ? "esiyor" : "geliyor");
      line.windText = line.wind.label + " " + verb + " · " + Math.round(line.wind.max) + " km/sa";
    });
    return lines;
  }

  const deg = v => { const r = Math.round(v); return (Object.is(r, -0) ? 0 : r) + "°"; };
  const mmText = v => (Math.round(v * 10) / 10).toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  // Plain text of one line (also used by the share image).
  function lineText(line) {
    return line.label + " · " + deg(line.lo) + " / " + deg(line.hi) + (line.text ? " · " + line.text : "") +
      (line.mm !== null && line.mm !== undefined ? " · " + mmText(line.mm) + " mm" : "") +
      (line.windText ? " · " + line.windText : "");
  }

  // Cloud cover (06–18 Istanbul average per day) from the ECMWF IFS hourly forecast on Open-Meteo.
  const CLOUD_API = "https://api.open-meteo.com/v1/forecast";
  let cloudCache = null;
  async function loadCloud(lat, lon) {
    if (cloudCache && Date.now() - cloudCache.at < 30 * 60000) return cloudCache.value;
    const url = CLOUD_API + "?latitude=" + lat + "&longitude=" + lon + "&hourly=cloud_cover&models=ecmwf_ifs025" +
      "&timezone=Europe%2FIstanbul&forecast_days=7";
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
    const doc = await response.json();
    const times = doc && doc.hourly && doc.hourly.time, values = doc && doc.hourly && doc.hourly.cloud_cover;
    if (!Array.isArray(times) || !Array.isArray(values)) throw new Error("Open-Meteo bulut verisi boş");
    const sums = {};
    times.forEach((time, i) => {
      const hour = Number(String(time).slice(11, 13)), v = num(values[i]);
      if (v === null || hour < 6 || hour > 18) return;
      const key = String(time).slice(0, 10);
      (sums[key] || (sums[key] = [])).push(v);
    });
    const value = {};
    Object.keys(sums).forEach(key => { value[key] = sums[key].reduce((a, b) => a + b, 0) / sums[key].length; });
    cloudCache = { at: Date.now(), value };
    return value;
  }

  function render(holder, lines) {
    holder.replaceChildren();
    for (const line of lines) {
      const row = document.createElement("div");
      row.className = "brief-spell brief-day-line";
      row.textContent = (line.icon ? line.icon + " " : "") + lineText(line);
      row.dataset.plain = lineText(line);
      holder.appendChild(row);
    }
  }

  root.GFSDayLines = { buildLines, lineText, loadCloud, render, wetKind, skyKind, observedRange, dateKey, windGroup, dayWind, COMPASS_TR, WIND_MIN_KMH };
})(typeof window !== "undefined" ? window : globalThis);
