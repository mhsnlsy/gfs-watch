(() => {
  "use strict";
  const LAT = 41.09068801924453, LON = 28.94343618192323;
  const API = "https://api.open-meteo.com/v1/forecast";
  const CACHE = "basit-hava-v1";
  const HOURS_SHOWN = 48;
  const I18N = window.BasitI18n, L = I18N.pack;
  const $ = id => document.getElementById(id);
  const num = v => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const dec = v => (Math.round(v * 10) / 10 + 0).toFixed(1).replace(".", L.decimal);
  const deg = v => (v === null ? "–" : dec(v) + "°");
  const mm = v => v.toLocaleString(L.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  // Sitenin tek saat düzeni model tablolarınınkidir: tahminin UTC saati TSİ diye
  // yazılır ve "şimdi" duvar saatidir (UTC + 3 saat). Tahmin saatleri bu düzende;
  // ölçüm, güncelleme ve gün doğumu/batımı gibi gerçek olaylar İstanbul saatinde kalır.
  const fmtIn = timeZone => (ms, options) => new Intl.DateTimeFormat(L.locale, { timeZone, hourCycle: "h23", ...options }).format(new Date(ms));
  const fmt = fmtIn("UTC");
  const fmtLocal = fmtIn("Europe/Istanbul");
  const clock = ms => fmt(ms, { hour: "2-digit", minute: "2-digit" });
  const clockLocal = ms => fmtLocal(ms, { hour: "2-digit", minute: "2-digit" });
  const dayKey = ms => fmt(ms, { year: "numeric", month: "2-digit", day: "2-digit" });
  const dayKeyLocal = ms => fmtLocal(ms, { year: "numeric", month: "2-digit", day: "2-digit" });
  const weekday = ms => fmt(ms, { weekday: "long" });
  const weekdayLocal = ms => fmtLocal(ms, { weekday: "long" });
  const TABLE_CLOCK_OFFSET_MS = 3 * 3600000;
  const tableNow = () => Date.now() + TABLE_CLOCK_OFFSET_MS;

  // ---- Veri ---------------------------------------------------------------
  async function request(model, hourly, daily) {
    const params = new URLSearchParams({ latitude: LAT, longitude: LON, models: model, hourly, timezone: "Europe/Istanbul", timeformat: "unixtime", past_days: 1, forecast_days: 15, wind_speed_unit: "kmh" });
    if (daily) params.set("daily", daily);
    const response = await fetch(API + "?" + params);
    if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
    const doc = await response.json();
    if (!doc.hourly || !Array.isArray(doc.hourly.time)) throw new Error("Boş yanıt");
    return doc;
  }

  async function download() {
    const aifs = await request("ecmwf_aifs025_single", "temperature_2m,relative_humidity_2m,apparent_temperature,cloud_cover,sunshine_duration,wind_speed_10m,wind_direction_10m", "sunrise,sunset");
    // Yüksek çözünürlüklü saatlik IFS; alınamazsa 0,25° açık veri.
    const rainFields = "precipitation,snowfall,cloud_cover";
    let ifs;
    try { ifs = await request("ecmwf_ifs", rainFields); }
    catch (error) { ifs = await request("ecmwf_ifs025", rainFields); }
    return { aifs, ifs, at: Date.now() };
  }

  // Islak termometre: istasyon kartındaki formülün aynısı.
  function wetBulb(t, rh) {
    if (t === null || rh === null || t < -20 || t > 50 || rh < 5 || rh > 100) return null;
    if (rh === 100) return t;
    const r = Math.min(rh, 99);
    const v = t * Math.atan(0.151977 * Math.sqrt(r + 8.313659)) + Math.atan(t + r) - Math.atan(r - 1.676331) +
      0.00391838 * Math.pow(r, 1.5) * Math.atan(0.023101 * r) - 4.686035;
    return Number.isFinite(v) ? Math.min(t, v) : null;
  }

  // Kar / karla karışık / yağmur: sitedeki ortak kural (2 m sıcaklığı 3,2° ve üstü yağmur; altında ıslak termometre ≤ 0,9° kar, üstü karla karışık).
  function phase(mmValue, temp, wb) {
    const w = wb === null ? temp : wb;
    const rules = window.IstanbulHavasiPrecipitationRules;
    if (rules) {
      const c = rules.classify(mmValue, temp, w).category;
      return c === "snow" || c === "mixed" ? c : "rain";
    }
    if (temp !== null && Math.round(temp * 10) / 10 >= 3.2) return "rain";
    return Math.round(w * 10) / 10 <= 0.9 ? "snow" : temp !== null || w <= 3.5 ? "mixed" : "rain";
  }

  // Hissedilen: kaynak vermezse Steadman görünür sıcaklık formülü.
  function apparent(t, rh, windKmh) {
    if (t === null || rh === null || windKmh === null) return null;
    const e = rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t));
    return t + 0.33 * e - 0.7 * windKmh / 3.6 - 4;
  }

  function build(raw) {
    const a = raw.aifs.hourly, r = raw.ifs.hourly;
    const rainAt = new Map(r.time.map((t, i) => [t, i]));
    const daily = raw.aifs.daily || {};
    // Günlük satırlar İstanbul gece yarısında başlar; gün doğumu/batımı gerçek olaydır.
    const sun = (daily.time || []).map((t, i) => ({ key: dayKeyLocal(t * 1000 + 43200000), rise: daily.sunrise[i] * 1000, set: daily.sunset[i] * 1000 }));
    const sunByKey = new Map(sun.map(s => [s.key, s]));
    const hours = [];
    a.time.forEach((t, i) => {
      const temp = num(a.temperature_2m?.[i]);
      if (temp === null) return;
      const ms = t * 1000;
      // Open-Meteo yağışı "önceki saatin toplamı"dır: 21:00 sütunu 21–22 arasını gösterir.
      const next = rainAt.get(t + 3600), here = rainAt.get(t);
      const rain = next === undefined ? null : num(r.precipitation?.[next]);
      const snow = next === undefined ? 0 : num(r.snowfall?.[next]) || 0;
      const cloud = num(a.cloud_cover?.[i]) ?? (here === undefined ? null : num(r.cloud_cover?.[here]));
      const sunshineSeconds = num(a.sunshine_duration?.[i]);
      const rh = num(a.relative_humidity_2m?.[i]), wind = num(a.wind_speed_10m?.[i]);
      const s = sunByKey.get(dayKeyLocal(ms));
      const mid = ms + 1800000;
      const isDay = s ? mid > s.rise && mid < s.set : true;
      const twilight = s ? Math.min(Math.abs(mid - s.rise), Math.abs(mid - s.set)) < 2700000 : false;
      hours.push({ ms, temp, rain, snow, cloud, sunshineSeconds, rh, wb: wetBulb(temp, rh), wind, dir: num(a.wind_direction_10m?.[i]), feels: num(a.apparent_temperature?.[i]) ?? apparent(temp, rh, wind), isDay, twilight });
    });
    // "Kuvvetli yağmur": sitenin ortak kuralı, 3 saatlik dilimde 5,25 mm (MGM'nin 12 saatte 21 mm sınırının dörtte biri).
    // Saatlik değer ECMWF IFS'tir; etiket, o saati ortalayan 3 saatlik toplama bakar.
    hours.forEach((h, i) => {
      h.rain3 = [hours[i - 1], h, hours[i + 1]].reduce((sum, x) => sum + (x && x.rain !== null ? x.rain : 0), 0);
    });
    const days = [];
    hours.forEach(h => {
      const key = dayKey(h.ms);
      let day = days[days.length - 1];
      if (!day || day.key !== key) days.push(day = { key, ms: h.ms, list: [] });
      day.list.push(h);
    });
    days.forEach(day => {
      const temps = day.list.map(h => h.temp);
      day.max = Math.max(...temps); day.min = Math.min(...temps);
      const rains = day.list.filter(h => h.rain !== null);
      day.rain = rains.length ? rains.reduce((sum, h) => sum + h.rain, 0) : null;
      day.sunrise = sunByKey.get(day.key)?.rise; day.sunset = sunByKey.get(day.key)?.set;
    });
    // Yarım kalan son gün en yüksek/en düşük için yanıltıcı olur.
    if (days.length > 1 && days[days.length - 1].list.length < 18) days.pop();
    return { hours, days };
  }

  // ---- Hava tipi ve simgeler ---------------------------------------------
  const HEAVY_RAIN_MM_PER_3H = (window.GFSHeavyRain && window.GFSHeavyRain.RAIN_MM_PER_3H) || 5.25;
  const isWet = h => h.rain !== null && h.rain >= 0.05;
  function kind(h) {
    if (isWet(h)) return phase(h.rain, h.temp, h.wb);
    if (h.cloud === null) return "partly";
    return h.cloud >= 70 ? "cloudy" : h.cloud >= 30 ? "partly" : "clear";
  }
  function label(h) {
    const k = kind(h);
    if (k === "rain") return h.rain < 0.5 ? L.rainLight : (Math.max(h.rain3 || 0, h.rain) >= HEAVY_RAIN_MM_PER_3H ? L.rainHeavy : L.rain);
    if (k === "mixed") return h.rain < 0.5 ? L.mixedLight : L.mixed;
    if (k === "snow") return h.rain < 0.5 ? L.snowLight : L.snow;
    if (k === "cloudy") return h.cloud >= 90 ? L.overcast : L.mostlyCloudy;
    if (k === "partly") return L.partly;
    return h.isDay ? L.sunny : L.clear;
  }
  const CLOUD = '<path fill="#fff" d="M9 25a6 6 0 0 1 .6-12 8.5 8.5 0 0 1 16.2 1.8A5.2 5.2 0 0 1 25 25Z"/>';
  const SUN = '<circle cx="17" cy="17" r="9" fill="#ffd04d"/>';
  const MOON = '<path fill="#cfe0ee" d="M20 6a11 11 0 1 0 9 15A9.5 9.5 0 0 1 20 6Z"/>';
  function icon(k, day, title) {
    let body;
    if (k === "clear") body = day ? SUN : MOON;
    else if (k === "partly") body = '<g transform="translate(5 -4) scale(.85)">' + (day ? SUN : MOON) + "</g>" + '<g transform="translate(0 5) scale(.85)">' + CLOUD + "</g>";
    else if (k === "cloudy") body = CLOUD;
    else {
      body = '<g transform="translate(0 -6)">' + CLOUD + "</g>" + (k === "rain"
        ? '<path stroke="#8fd0ff" stroke-width="2.4" stroke-linecap="round" d="M12 23l-3 7M19 23l-3 7M26 23l-3 7"/>'
        : k === "mixed"
          ? '<path stroke="#8fd0ff" stroke-width="2.4" stroke-linecap="round" d="M12 23l-3 7M26 23l-3 7"/><g fill="#fff"><circle cx="18" cy="28" r="2"/></g>'
          : '<g fill="#fff"><circle cx="10" cy="25" r="2"/><circle cx="18" cy="29" r="2"/><circle cx="25" cy="24" r="2"/></g>');
    }
    return '<svg viewBox="0 0 34 34" role="img" aria-label="' + title + '">' + body + "</svg>";
  }

  // ---- Sahne --------------------------------------------------------------
  const canvas = $("fall"), ctx = canvas.getContext("2d");
  const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let drops = [], mode = "", frame = 0, windPush = 0;
  function particles(k, amount, wind) {
    mode = k === "rain" || k === "snow" || k === "mixed" ? k : "";
    canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
    windPush = Math.min(4, (wind || 0) / 12);
    const count = mode ? Math.round(Math.min(220, 50 + Math.sqrt(amount) * 90)) : 0;
    drops = Array.from({ length: count }, () => ({ x: Math.random() * canvas.width, y: Math.random() * canvas.height, s: 0.6 + Math.random() * 0.8, flake: Math.random() < 0.5 }));
    cancelAnimationFrame(frame);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (mode) draw();
  }
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "rgba(200,230,255,.55)"; ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 1.2;
    drops.forEach(d => {
      if (mode === "rain" || (mode === "mixed" && !d.flake)) {
        ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - windPush * 2, d.y + 13 * d.s); ctx.stroke();
        d.y += 9 * d.s; d.x -= windPush;
      } else {
        ctx.beginPath(); ctx.arc(d.x, d.y, 2.2 * d.s, 0, 7); ctx.fill();
        d.y += 1.1 * d.s; d.x += Math.sin(d.y / 24) * 0.5 - windPush * 0.25;
      }
      if (d.y > canvas.height) { d.y = -14; d.x = Math.random() * (canvas.width + 80); }
      if (d.x < -10) d.x += canvas.width + 20;
    });
    if (!still) frame = requestAnimationFrame(draw);
  }

  // ---- İstasyon (MGM Eyüpsultan) ------------------------------------------
  const STATION_API = String(window.GFS_WATCH_API_BASE || window.location.origin).replace(/\/$/, "") + "/api";
  const FRESH_MS = 90 * 60000; // anasayfadaki tazelik sınırıyla aynı
  let station = null, history = [], historyAt = 0;
  const value = v => (v === null || v === undefined || v === "" ? null : num(Number(v)));

  async function getStation(path) {
    const response = await fetch(STATION_API + path, { cache: "no-store" });
    if (!response.ok) throw new Error("İstasyon HTTP " + response.status);
    return response.json();
  }

  async function loadStation() {
    try { station = (await getStation("/stations/eyupsultan")).station || station; }
    catch (error) { /* son ölçüm korunur */ }
    if (Date.now() - historyAt > 600000) {
      try {
        history = (await getStation("/history/eyupsultan?hours=24")).samples || history;
        historyAt = Date.now();
      } catch (error) { /* sonraki turda yeniden */ }
    }
    if (!shown.length) return;
    renderTiles();
    paintNowIcon();
    if (selected === 0) {
      // Sahne her 30 sn'de yeniden kurulmasın: yalnızca hava tipi değiştiyse.
      const h = nowHour();
      if (kind(h) + label(h) !== nowSig) showHour(0); else { showNow(); paintObs(); }
    }
  }

  function liveReading() {
    const at = Date.parse(station?.observed_at_utc || "");
    if (!Number.isFinite(at) || Date.now() - at > FRESH_MS || value(station.temperature_2m_c) === null) return null;
    const temp = value(station.temperature_2m_c), rh = value(station.humidity_percent), wb = value(station.wet_bulb_c);
    const pressure = [station.actual_station_pressure_hpa, station.station_pressure_hpa, station.pressure_hpa].map(value).find(v => v !== null);
    return {
      at, temp, rh, feels: value(station.feels_like_c),
      wb: wb !== null ? wb : wetBulb(temp, rh),
      pressure: pressure === undefined ? null : pressure,
      wind: value(station.wind_speed_10m_kmh), dir: value(station.wind_direction_degrees),
      rain1h: value(station.precipitation_1h_mm),
    };
  }

  // "Şimdi" saati: istasyon taze ise sıcaklık, nem, rüzgâr ve son 1 saat yağışı ölçümden gelir;
  // gökyüzü (bulut) modelden kalır. Yağış türü ölçülen ıslak termometreyle belirlenir.
  function nowHour() {
    const base = shown[0], live = liveReading();
    if (!live) return base;
    const pick = (a, b) => (a !== null ? a : b);
    return { ...base, temp: live.temp, rh: pick(live.rh, base.rh), wb: pick(live.wb, base.wb), rain: pick(live.rain1h, base.rain),
      wind: pick(live.wind, base.wind), dir: live.wind !== null ? live.dir : base.dir };
  }

  function paintNowIcon() {
    const svg = document.querySelector('#hours .hour[data-i="0"] svg');
    if (!svg || !shown.length) return;
    const h = nowHour();
    svg.outerHTML = icon(kind(h), h.isDay, label(h));
  }

  // Bugünün (İstanbul günü) ölçülen en yüksek ve en düşük sıcaklığı.
  function observedRange(live) {
    const today = dayKeyLocal(Date.now());
    const temps = history.filter(s => Number.isFinite(Date.parse(s.observed_at_utc)) && dayKeyLocal(Date.parse(s.observed_at_utc)) === today)
      .map(s => value(s.temperature_c)).filter(v => v !== null);
    if (!temps.length) return null;
    temps.push(live.temp);
    return { max: Math.max(...temps), min: Math.min(...temps) };
  }

  // "Şimdi" seçiliyken sıcaklık, hissedilen ve gün aralığı ölçümden gelir.
  function showNow() {
    if (!shown.length) return;
    const live = liveReading();
    if (!live) { $("when").textContent = L.whenNoStation; paintModel(shown[0]); return; }
    $("when").textContent = L.whenStation(clockLocal(live.at));
    $("temp").textContent = deg(live.temp);
    $("feels").textContent = L.feels(deg(live.feels));
    const range = observedRange(live);
    if (range) $("range").textContent = "↑ " + deg(range.max) + " / ↓ " + deg(range.min);
    else paintRange(shown[0]);
  }

  function paintRange(h) {
    const day = data.days.find(d => d.key === dayKey(h.ms));
    $("range").textContent = day ? "↑ " + deg(day.max) + " / ↓ " + deg(day.min) : "";
  }
  function paintModel(h) {
    $("temp").textContent = deg(h.temp);
    $("feels").textContent = L.feels(deg(h.feels));
    paintRange(h);
  }

  // ---- Ekran --------------------------------------------------------------
  let data = null, shown = [], selected = 0, nowSig = "";
  function showHour(index) {
    selected = index;
    const h = index === 0 ? nowHour() : shown[index], k = kind(h);
    if (index === 0) nowSig = k + label(h);
    $("scene").className = "scene " + (h.twilight ? "twilight" : h.isDay ? "day" : "night") + " " + k +
      (k === "cloudy" || k === "rain" || k === "snow" || k === "mixed" ? " dull" : "");
    particles(k, h.rain || 0, h.wind);
    $("back").hidden = index === 0;
    $("cond").textContent = label(h);
    if (index === 0) showNow();
    else {
      $("when").textContent = weekday(h.ms) + " " + clock(h.ms) + L.forecastSuffix;
      paintModel(h);
    }
    document.querySelectorAll(".hour,.bar").forEach(node => node.classList.toggle("on", Number(node.dataset.i) === index));
    paintObs();
  }

  function renderHours() {
    const step = 66;
    const temps = shown.map(h => h.temp), lo = Math.min(...temps), hi = Math.max(...temps);
    const y = t => 30 - (hi === lo ? 0.5 : (t - lo) / (hi - lo)) * 22;
    const points = shown.map((h, i) => (i * step + step / 2) + "," + y(h.temp).toFixed(1));
    const dots = shown.map((h, i) => '<circle cx="' + (i * step + 33) + '" cy="' + y(h.temp).toFixed(1) + '" r="4.5"/><text x="' + (i * step + 33) + '" y="' + (y(h.temp) + 22).toFixed(1) + '">' + deg(h.temp) + "</text>").join("");
    const name = (h, i) => (i === 0 ? L.now : clock(h.ms) === "00:00" ? fmt(h.ms, { weekday: "short" }) : clock(h.ms));
    $("hours").innerHTML = '<div class="strip">' + shown.map((h, i) =>
      '<button type="button" class="hour" data-i="' + i + '">' + name(h, i) + icon(kind(i === 0 ? nowHour() : h), h.isDay, label(i === 0 ? nowHour() : h)) +
      '<span class="mm">' + (isWet(h) ? mm(h.rain) + " mm" : "") + "</span></button>").join("") +
      '<svg class="line" width="' + shown.length * step + '" height="56">' + '<polyline points="' + points.join(" ") + '"/>' + dots + "</svg></div>";
    const top = Math.max(2, ...shown.map(h => h.rain || 0));
    $("rain").innerHTML = '<div class="strip">' + shown.map((h, i) =>
      '<button type="button" class="bar" data-i="' + i + '">' +
      (h.rain > 0 ? '<i style="height:' + Math.max(3, Math.sqrt(h.rain / top) * 100).toFixed(0) + 'px"></i>' : '<i class="zero"></i>') +
      "<b>" + (h.rain === null ? "–" : mm(h.rain)) + "</b><span>" + name(h, i) + "</span></button>").join("") + "</div>";
  }

  function rainSentence() {
    const next = shown.slice(0, 24);
    const first = next.findIndex(isWet);
    if (first < 0) return L.none24;
    const word = L.words[kind(next[first])];
    if (first > 0) return L.startsAt(word, dayKey(next[first].ms) === dayKey(tableNow()), clock(next[first].ms));
    const end = next.findIndex(h => !isWet(h));
    return end < 0 ? L.allDay(word) : L.until(word, clock(next[end].ms));
  }

  function showSummarySlide(index) {
    const slides = [...$("slides").children];
    const dots = [...$("dots").querySelectorAll("button[data-slide]")];
    if (!slides.length || !dots.length) return;
    const active = Math.max(0, Math.min(slides.length - 1, Number(index) || 0));
    slides.forEach((slide, i) => {
      const selected = i === active;
      slide.classList.toggle("active", selected);
      slide.setAttribute("aria-hidden", String(!selected));
    });
    dots.forEach((dot, i) => {
      const selected = i === active;
      dot.classList.toggle("on", selected);
      dot.setAttribute("aria-pressed", String(selected));
    });
  }

  function renderSummary(todayIndex) {
    const lowest = Math.min(...shown.slice(0, 24).map(h => h.temp));
    $("lead").textContent = L.lead(rainSentence(), deg(lowest));
    const total = shown.slice(0, 24).reduce((sum, h) => sum + (h.rain || 0), 0);
    // Bu sayfanın tahmin saatleri UTC saat tabanını TSİ olarak gösterir.
    // Bu nedenle gün anahtarı ve 16:00 eşiği de dayKey/clock + tableNow ile hesaplanır.
    const forecastNow = tableNow();
    const todayKey = dayKey(forecastNow);
    const afterSunsetCutoff = Number(clock(forecastNow).slice(0, 2)) >= 16;
    const localForecastDays = new Map();
    data.hours.forEach(h => {
      const key = dayKey(h.ms);
      if (h.ms < forecastNow || key < todayKey || (afterSunsetCutoff && key === todayKey)) return;
      if (!localForecastDays.has(key)) localForecastDays.set(key, []);
      localForecastDays.get(key).push(h);
    });
    let sunny = null;
    for (const [key, list] of localForecastDays) {
      // Kapalı gün içindeki kısa açılmalar yetmez: gün geneli de güneşli olmalı.
      const daylight = list.filter(h => h.isDay);
      const cloudSamples = daylight.map(h => h.cloud).filter(v => v !== null);
      const meanDaylightCloud = cloudSamples.length
        ? cloudSamples.reduce((sum, value) => sum + value, 0) / cloudSamples.length
        : 100;
      const totalSunshineHours = daylight.reduce(
        (sum, h) => sum + (h.sunshineSeconds === null ? 0 : h.sunshineSeconds), 0
      ) / 3600;
      // Gün ortalaması bulutluluk ≤%55 ve toplam güneşlenme ≥3 saat değilse bu günü atla.
      if (daylight.length < 6 || meanDaylightCloud > 55 || totalSunshineHours < 3) continue;

      // Ayrıca en az 3 ardışık gündüz saatinde ≥20 dk güneş, bulut ≤%55 ve yağış ≤0,1 mm ara.
      let windowHours = [];
      for (const h of daylight) {
        const sunnyEnough = h.sunshineSeconds !== null && h.sunshineSeconds >= 1200 &&
          h.cloud !== null && h.cloud <= 55;
        const dryEnough = h.rain !== null && h.rain <= 0.1;
        if (!sunnyEnough || !dryEnough) {
          windowHours = [];
          continue;
        }
        if (windowHours.length && h.ms - windowHours[windowHours.length - 1].ms !== 3600000) {
          windowHours = [];
        }
        windowHours.push(h);
        if (windowHours.length >= 3) {
          const first = windowHours[0];
          const last = windowHours[windowHours.length - 1];
          sunny = {
            key,
            ms: list[0].ms,
            startMs: first.ms,
            endMs: last.ms + 3600000
          };
          break;
        }
      }
      if (sunny) break;
    }
    const today = data.days[todayIndex], tomorrow = data.days[todayIndex + 1];
    const diff = tomorrow ? Math.round((tomorrow.max - today.max) * 10) / 10 : null;
    const gust = shown.slice(0, 24).reduce((best, h) => ((h.wind || 0) > (best.wind || 0) ? h : best));
    const slides = [
      [total >= 0.2 ? L.umbrellaYes : L.umbrellaNo, L.umbrellaText(mm(total))],
      [L.sunnyTitle, sunny ? L.sunnyYes(weekdayLocal(sunny.ms), fmtLocal(sunny.ms, { day: "numeric", month: "long" }), clockLocal(sunny.startMs), clockLocal(sunny.endMs)) : L.sunnyNo],
      [L.tomorrowTitle, diff === null ? L.noData : diff === 0 ? L.sameMax : L.diffText(dec(Math.abs(diff)), diff > 0)],
      [L.windTitle, L.windText(weekday(gust.ms), clock(gust.ms), windName(gust.dir), Math.round(gust.wind || 0))],
    ];
    $("slides").innerHTML = slides.map(([title, text], i) =>
      '<article class="slide' + (i === 0 ? " active" : "") + '" data-slide="' + i + '" aria-hidden="' + (i !== 0) + '">' +
      "<h3>" + title + "</h3><p>" + text + "</p></article>").join("");
    $("dots").innerHTML = slides.map((_, i) =>
      '<button type="button" class="dot' + (i === 0 ? " on" : "") + '" data-slide="' + i +
      '" aria-label="' + (i + 1) + '. özeti göster" aria-pressed="' + (i === 0) + '"></button>').join("");
  }

  function dayKind(list) {
    if (!list.length) return null;
    const wet = list.filter(isWet);
    if (wet.length >= 2 || wet.reduce((s, h) => s + h.rain, 0) >= 0.5) { const ks = wet.map(kind); return ks.includes("snow") ? "snow" : ks.includes("mixed") ? "mixed" : "rain"; }
    const clouds = list.filter(h => h.cloud !== null);
    const mean = clouds.length ? clouds.reduce((s, h) => s + h.cloud, 0) / clouds.length : 50;
    return mean >= 70 ? "cloudy" : mean >= 30 ? "partly" : "clear";
  }
  const KIND_NAMES = L.kinds;

  const WINDS = L.winds;
  const windName = dir => (dir === null ? "" : WINDS[Math.round(dir / 45) % 8]);

  // 00, 03, … 21 dilimleri: sıcaklık ve rüzgâr dilim başındaki değer, yağış 3 saatin toplamı.
  function slots(day) {
    const byMs = new Map(day.list.map(h => [h.ms, h]));
    return day.list.filter(h => Number(clock(h.ms).slice(0, 2)) % 3 === 0).map(h => {
      const parts = [0, 1, 2].map(i => byMs.get(h.ms + i * 3600000));
      const full = parts.every(p => p && p.rain !== null);
      const rain = full ? parts.reduce((sum, p) => sum + p.rain, 0) : null;
      const snow = full ? parts.reduce((sum, p) => sum + p.snow, 0) : 0;
      return { ...h, rain, snow };
    });
  }

  function slotTable(day) {
    const rows = slots(day).map(h => {
      // Ok, rüzgârın gittiği yönü gösterir.
      const arrow = h.dir === null ? "" : '<i style="transform:rotate(' + Math.round((h.dir + 180) % 360) + 'deg)">↑</i>';
      return "<tr><th>" + clock(h.ms) + "</th><td>" + icon(kind(h), h.isDay, label(h)) + "</td><td><b>" + deg(h.temp) + "</b></td>" +
        '<td class="wet">' + (h.rain === null ? "–" : mm(h.rain)) + "</td>" +
        "<td>" + (h.wind === null ? "–" : arrow + Math.round(h.wind)) + "<small>" + windName(h.dir) + "</small></td></tr>";
    }).join("");
    return '<table><thead><tr><th>' + L.thead[0] + '</th><th></th><th>' + L.thead[1] + '</th><th>' + L.thead[2] + '</th><th>' + L.thead[3] + '</th></tr></thead><tbody>' + rows + "</tbody></table>";
  }

  function renderDays(todayIndex) {
    const open = new Set([...document.querySelectorAll("#days details[open]")].map(node => node.dataset.key));
    $("days").innerHTML = data.days.slice(Math.max(0, todayIndex - 1)).map(d => {
      const offset = data.days.indexOf(d) - todayIndex;
      const icons = [true, false].map(light => {
        const k = dayKind(d.list.filter(h => h.isDay === light));
        return k ? icon(k, light, (light ? L.day : L.night) + KIND_NAMES[k]) : "<svg></svg>";
      }).join("");
      const name = offset === -1 ? L.yesterday : offset === 0 ? L.today : offset === 1 ? L.tomorrow : weekday(d.ms);
      return '<details data-key="' + d.key + '"' + (open.has(d.key) ? " open" : "") + '><summary class="dayrow' + (offset < 0 ? " past" : "") + '"><div class="name">' + name + "<small>" + fmt(d.ms, { day: "numeric", month: "long" }) + "</small></div>" +
        '<div class="sum">' + (d.rain !== null && d.rain >= 0.1 ? mm(d.rain) + " mm" : "") + "</div>" + icons +
        '<div class="t">' + deg(d.max) + "<span>" + deg(d.min) + '</span></div><em aria-hidden="true"></em></summary>' + slotTable(d) + "</details>";
    }).join("");
  }


  // Gezi uygunluğu: gündüz saatlerinin skoru; en iyi 3 saatlik pencere.
  function renderTrip(todayIndex) {
    const host = $("trip");
    const scorer = window.IstanbulHavasiTripScore;
    if (!host || !scorer) return;
    const hourOf = h => Number(clock(h.ms).slice(0, 2));
    const best = scorer.bestWindow(shown);
    const rows = data.days.slice(todayIndex, todayIndex + 4).map(d => {
      const r = scorer.daySummary(d.list, hourOf);
      if (!r) return "";
      const name = d.key === dayKey(tableNow()) ? L.today : d.key === dayKey(tableNow() + 86400000) ? L.tomorrow : weekday(d.ms);
      return '<div class="trip-row"><span>' + name + '</span><i class="trip-bar"><b style="width:' + r.value + '%"></b></i><strong>' + r.value +
        '</strong><small>' + L.tripLabels[r.labelKey] + (r.reasonKey ? " · " + L.tripReasons[r.reasonKey] : "") + "</small></div>";
    }).join("");
    const head = best && best.value >= 40
      ? L.tripBest(dayKey(best.startMs) === dayKey(tableNow()) ? L.todayLower : weekday(best.startMs), clock(best.startMs), clock(best.endMs), best.value, L.tripLabels[best.labelKey])
      : best ? L.tripNone : L.tripNoWindow;
    host.innerHTML = "<h3>" + L.tripTitle + "</h3><p class=\"trip-head\">" + head + "</p>" + rows +
      '<p class="trip-note">' + L.tripNote + "</p>";
  }

  // Gün doğumu ve batımı.
  function renderTiles() {
    if (!data || !shown.length) return;
    const today = data.days.find(d => d.key === dayKey(tableNow())) || data.days[0];
    const tiles = [
      [L.sunrise, today && today.sunrise ? clockLocal(today.sunrise) : "–"],
      [L.sunset, today && today.sunset ? clockLocal(today.sunset) : "–"],
    ];
    $("tiles").innerHTML = tiles.map(t => '<div class="tile"><h3>' + t[0] + "</h3><p>" + t[1] + "</p></div>").join("");
  }

  // Hissedilen satırının altı: ıslak termometre, nem, rüzgâr; "Şimdi"de istasyondan basınç ve son 1 saat yağış.
  function paintObs() {
    if (!shown.length) return;
    const live = selected === 0 ? liveReading() : null;
    const h = selected === 0 ? nowHour() : shown[selected];
    const items = [
      [L.wetBulb, h.wb === null ? "–" : deg(h.wb)],
      [L.humidity, h.rh === null ? "–" : L.humidityValue(Math.round(h.rh))],
      [L.wind, h.wind === null ? "–" : [windName(h.dir), Math.round(h.wind) + " " + L.kmh].filter(Boolean).join(" ")],
    ];
    if (live && live.pressure !== null) items.push([L.pressure, dec(live.pressure) + " hPa"]);
    if (live && live.rain1h !== null) items.push([L.rainLastHour, mm(live.rain1h) + " mm"]);
    else if (!live && h.rain !== null) items.push([L.rainLabel, mm(h.rain) + " mm"]);
    $("obs").innerHTML = items.map(t => "<span>" + t[0] + " <b>" + t[1] + "</b></span>").join("");
  }

  function render(raw) {
    const next = build(raw);
    const start = next.hours.findIndex(h => h.ms + 3600000 > tableNow());
    if (start < 0) throw new Error("Güncel tahmin yok");
    const keep = selected && shown[selected] ? shown[selected].ms : null;
    data = next;
    shown = data.hours.slice(start, start + HOURS_SHOWN);
    const todayIndex = Math.max(0, data.days.findIndex(d => d.key === dayKey(tableNow())));
    $("content").hidden = false;
    $("error").hidden = true;
    renderHours(); renderSummary(todayIndex); renderDays(todayIndex); renderTiles(); renderTrip(todayIndex);
    $("updated").textContent = L.updated + fmtLocal(raw.at, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    showHour(Math.max(0, shown.findIndex(h => h.ms === keep)));
  }

  // Saatlik tahmin, yağış ve özet kartları: dokunmatik kaydırma + masaüstü fare kontrolü.
  function bind() {
    ["hours", "rain"].forEach(id => $(id).addEventListener("click", event => {
      const button = event.target.closest("[data-i]");
      if (button) showHour(Number(button.dataset.i));
    }));

    let timer = 0, touched = false;
    const strip = $("hours");

    function enableHorizontalScroll(element) {
      let drag = null, suppressClick = false, suppressTimer = 0;

      // Masaüstünde fareyle basılı tutup sürükle.
      element.addEventListener("pointerdown", event => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startScroll: element.scrollLeft,
          active: false
        };
      });

      document.addEventListener("pointermove", event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.active && Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy)) {
          drag.active = true;
          element.classList.add("is-dragging");
          if (element === strip) touched = true;
        }
        if (!drag.active) return;
        event.preventDefault();
        element.scrollLeft = drag.startScroll - dx;
      }, { passive: false });

      const finishDrag = event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (drag.active) {
          suppressClick = true;
          clearTimeout(suppressTimer);
          suppressTimer = setTimeout(() => { suppressClick = false; }, 250);
        }
        element.classList.remove("is-dragging");
        drag = null;
      };
      document.addEventListener("pointerup", finishDrag);
      document.addEventListener("pointercancel", finishDrag);

      // Sürükleme sonunda altındaki saat düğmesine yanlışlıkla tıklanmasını önle.
      element.addEventListener("click", event => {
        if (!suppressClick) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
        clearTimeout(suppressTimer);
      }, true);

      // Normal fare tekerleğini yatay kaydırmaya çevir; kenardayken sayfa kayabilir.
      element.addEventListener("wheel", event => {
        if (event.ctrlKey || element.scrollWidth <= element.clientWidth + 1) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (Math.abs(delta) < 1) return;
        const max = element.scrollWidth - element.clientWidth;
        const canMove = delta > 0 ? element.scrollLeft < max - 1 : element.scrollLeft > 1;
        if (!canMove) return;
        element.scrollLeft += delta;
        event.preventDefault();
        if (element === strip) touched = true;
      }, { passive: false });

      // Klavye ile erişim: Tab ile alana gel, ardından ← / → kullan.
      element.addEventListener("keydown", event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        if (element.scrollWidth <= element.clientWidth + 1) return;
        event.preventDefault();
        element.scrollBy({ left: event.key === "ArrowRight" ? 220 : -220, behavior: "smooth" });
        if (element === strip) touched = true;
      });
    }

    enableHorizontalScroll(strip);
    enableHorizontalScroll($("rain"));

    ["touchstart", "pointerdown", "wheel"].forEach(type =>
      strip.addEventListener(type, () => { touched = true; }, { passive: true })
    );
    strip.addEventListener("scroll", () => {
      if (!touched) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const max = strip.scrollWidth - strip.clientWidth;
        const index = strip.scrollLeft >= max - 2 ? shown.length - 1 : Math.round(strip.scrollLeft / 66);
        if (shown[index] && index !== selected) showHour(index);
      }, 90);
    }, { passive: true });

    $("back").addEventListener("click", () => {
      touched = false;
      strip.scrollLeft = 0;
      $("rain").scrollLeft = 0;
      showHour(0);
    });
    $("dots").addEventListener("click", event => {
      const dot = event.target.closest("button[data-slide]");
      if (dot) showSummarySlide(Number(dot.dataset.slide));
    });
    $("dots").addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const dots = [...$("dots").querySelectorAll("button[data-slide]")];
      const current = dots.indexOf(document.activeElement);
      if (current < 0 || !dots.length) return;
      event.preventDefault();
      const next = (current + (event.key === "ArrowRight" ? 1 : -1) + dots.length) % dots.length;
      dots[next].focus();
      showSummarySlide(next);
    });
    window.addEventListener("resize", () => {
      if (shown[selected] && canvas.width !== canvas.clientWidth) showHour(selected);
    });
  }

  function cached() {
    try { const raw = JSON.parse(localStorage.getItem(CACHE)); return raw && Date.now() - raw.at < 12 * 3600000 ? raw : null; }
    catch (error) { return null; }
  }
  let lastLoad = 0;
  async function load() {
    lastLoad = Date.now();
    try {
      const raw = await download();
      render(raw);
      try { localStorage.setItem(CACHE, JSON.stringify(raw)); } catch (error) { /* depolama kapalı olabilir */ }
    } catch (error) {
      $("error").hidden = false;
      $("error").textContent = data ? L.noUpdate : L.failed(error.message);
      if (!data) $("when").textContent = L.noDataShort;
    }
  }

  bind();
  const saved = cached();
  if (saved) { try { render(saved); } catch (error) { data = null; } }
  load();
  loadStation();
  setInterval(load, 900000);
  setInterval(() => { if (!document.hidden) loadStation(); }, 30000);
  ["pageshow", "focus", "online"].forEach(name => window.addEventListener(name, loadStation));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { loadStation(); if (Date.now() - lastLoad > 600000) load(); } });
})();
