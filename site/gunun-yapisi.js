// /gunun-yapisi: masadaki telefon için tam ekran "günün yapısı" çerçevesi.
// Her gün (İstanbul tarihine göre) listeden sıradaki yapı gösterilir; köşede saat, Balkon ölçümü ve ECMWF günlük satırları.
// Ekranı açık tutmak için Screen Wake Lock kullanılır; gece 23:00–07:00 arası ekran karartılır (?gece=0 kapatır).
// Test için: ?gun=YYYY-MM-DD o günün yapısını, ?yapi=<id> belirli bir yapıyı açar; ?saat=HH gece kipini dener.
(function () {
  "use strict";
  const TZ = "Europe/Istanbul";
  const YAPILAR = window.ISTANBUL_YAPILAR || [];
  const params = new URLSearchParams(location.search);
  const NIGHT_FROM = 23, NIGHT_TO = 7;
  const nightEnabled = params.get("gece") !== "0";
  const $ = id => document.getElementById(id);
  const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  // ---- Tarih ve saat (her zaman İstanbul saatiyle) ----
  function parts(ms) {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const o = {};
    f.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; });
    return o;
  }
  function dayKey(ms) { const p = parts(ms); return p.year + "-" + p.month + "-" + p.day; }
  function hourNow() { return params.has("saat") ? Number(params.get("saat")) : Number(parts(Date.now()).hour); }
  function dayNumber(key) { return Math.round(Date.parse(key + "T00:00:00Z") / 86400000); }
  const longDate = new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  function tickClock() {
    const now = Date.now();
    $("clock").textContent = clockFmt.format(new Date(now));
    const d = longDate.format(new Date(now));
    $("date").textContent = d.charAt(0).toLocaleUpperCase("tr-TR") + d.slice(1);
    const h = hourNow();
    document.body.classList.toggle("night", nightEnabled && (h >= NIGHT_FROM || h < NIGHT_TO));
  }

  // ---- Günün yapısı ----
  let photos = {};
  let offset = 0;          // "Önceki/Sonraki" ile gezinme; gün değişince sıfırlanır
  let shownDay = null;

  function todayKey() {
    const forced = params.get("gun");
    return /^\d{4}-\d{2}-\d{2}$/.test(forced || "") ? forced : dayKey(Date.now());
  }
  function buildingFor(key, extra) {
    if (!YAPILAR.length) return null;
    const pinned = params.get("yapi");
    const pinnedIndex = pinned ? YAPILAR.findIndex(b => b.id === pinned) : -1;
    const base = pinnedIndex >= 0 ? pinnedIndex : dayNumber(key);
    const n = YAPILAR.length;
    return YAPILAR[(((base + extra) % n) + n) % n];
  }
  function renderBuilding() {
    const key = todayKey();
    shownDay = key;
    const b = buildingFor(key, offset);
    if (!b) return;
    $("kicker").textContent = offset === 0 ? "Günün yapısı" : (offset > 0 ? "Sonraki günlerden" : "Önceki günlerden");
    $("name").textContent = b.ad;
    $("meta").innerHTML = "";
    const year = document.createElement("b"); year.textContent = b.yil;
    $("meta").append(year, document.createTextNode(" · " + b.semt));
    $("text").textContent = b.metin;
    const photo = photos[b.id];
    const img = $("photo");
    if (photo && photo.url) {
      if (img.dataset.src !== photo.url) {
        img.classList.remove("ready");
        img.dataset.src = photo.url;
        img.onload = () => img.classList.add("ready");
        img.onerror = () => { img.classList.remove("ready"); $("credit").textContent = ""; };
        img.src = photo.url;
      }
      $("credit").textContent = "Fotoğraf: " + photo.artist + " · " + photo.license + " · Wikimedia Commons";
    } else {
      img.classList.remove("ready");
      img.removeAttribute("src");
      img.dataset.src = "";
      $("credit").textContent = "";
    }
    // Yarının fotoğrafını önceden indir (gece yarısı geçişi bekletmesin).
    const next = buildingFor(key, offset + 1);
    if (next && photos[next.id]) { const pre = new Image(); pre.referrerPolicy = "no-referrer"; pre.src = photos[next.id].url; }
  }
  async function loadPhotos() {
    try {
      const r = await fetch("./gunun-yapisi-foto.json", { cache: "no-cache" });
      if (r.ok) { const doc = await r.json(); photos = (doc && doc.photos) || {}; }
    } catch (_) { /* fotoğrafsız da çalışır */ }
    renderBuilding();
  }

  // ---- Hava durumu köşesi ----
  function wetBulb(t, rh) {
    if (!Number.isFinite(t) || !Number.isFinite(rh) || rh < 5 || rh > 100) return null;
    if (rh >= 100) return t;
    return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
  }
  function classify(mm, t, rh) {
    const rules = window.IstanbulHavasiPrecipitationRules;
    if (!rules || typeof rules.classify !== "function") return "rain";
    const r = rules.classify(mm, Number.isFinite(t) ? t : null, wetBulb(t, rh));
    return r && r.category ? r.category : "rain";
  }
  const deg = v => { const r = Math.round(v); return (Object.is(r, -0) ? 0 : r) + "°"; };
  const one = v => (Math.round(v * 10) / 10).toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  let ecmwf = null, cloud = null, ecmwfAt = 0, todayIcon = "";
  async function loadBalkon() {
    try {
      const r = await fetch("/api/stations/balkon?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const doc = await r.json();
      const s = doc && doc.ok === true ? doc.station : null;
      const t = s && num(s.temperature_2m_c);
      if (t === null) throw new Error("Balkon verisi yok");
      $("wx-temp").textContent = one(t) + "°";
      const bits = [];
      const feels = num(s.feels_like_c), rh = num(s.humidity_percent);
      if (feels !== null && Math.abs(feels - t) >= 1) bits.push("Hissedilen " + deg(feels));
      if (rh !== null) bits.push("Nem %" + Math.round(rh));
      bits.unshift(s.status === "live" ? "Balkon" : "Balkon (eski ölçüm)");
      $("wx-sub").textContent = bits.join(" · ");
    } catch (_) {
      if ($("wx-temp").textContent === "--°") $("wx-sub").textContent = "Balkon verisine şu an ulaşılamıyor";
    }
  }
  async function loadEcmwf() {
    try {
      const r = await fetch("/api/ecmwf/latest?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const doc = await r.json();
      if (doc && Array.isArray(doc.daily_summary) && Array.isArray(doc.forecasts)) { ecmwf = doc; ecmwfAt = Date.now(); }
    } catch (_) { /* son veriyle devam */ }
    renderDays();
    try { if (window.GFSDayLines) cloud = await window.GFSDayLines.loadCloud(41.0907, 28.9434); } catch (_) { /* bulutsuz satırlar */ }
    renderDays();
  }
  function renderDays() {
    const api = window.GFSDayLines;
    const holder = $("wx-days");
    if (!api || !ecmwf) return;
    let lines = [];
    try {
      lines = api.buildLines({ now: Date.now(), daily: ecmwf.daily_summary, points: ecmwf.forecasts, cloud, observed: [], classify });
    } catch (_) { lines = []; }
    const count = matchMedia("(orientation: portrait)").matches ? 2 : 3;
    holder.replaceChildren();
    lines.slice(0, count).forEach(line => {
      const row = document.createElement("div");
      const label = line.label.replace(/ \(.*\)$/, "");
      let text = (line.icon ? line.icon + " " : "") + label + " " + deg(line.lo) + " / " + deg(line.hi);
      if (line.mm !== null && line.mm !== undefined) text += " · " + one(line.mm) + " mm";
      else if (line.text) text += " · " + line.text;
      row.textContent = text;
      holder.appendChild(row);
    });
    todayIcon = lines[0] && lines[0].icon || "";
    $("wx-icon").textContent = todayIcon;
  }

  // ---- Ekranı açık tutma, tam ekran, gezinme ----
  let wakeLock = null;
  async function keepAwake() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return false;
    try {
      if (!wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => { wakeLock = null; });
      }
      return true;
    } catch (_) { return false; }
  }
  function hint(text, ms) {
    const el = $("hint");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(hint.timer);
    hint.timer = setTimeout(() => el.classList.remove("show"), ms || 4000);
  }
  let controlsTimer = 0;
  function showControls() {
    $("controls").classList.add("show");
    clearTimeout(controlsTimer);
    controlsTimer = setTimeout(() => $("controls").classList.remove("show"), 7000);
  }
  document.addEventListener("click", async event => {
    const go = event.target && event.target.closest && event.target.closest("[data-go]");
    if (go) {
      const step = Number(go.dataset.go);
      offset = step === 0 ? 0 : offset + step;
      renderBuilding();
      showControls();
      return;
    }
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); } catch (_) {}
    }
    const awake = await keepAwake();
    if (!awake) hint("Ekranı açık tutma bu tarayıcıda desteklenmiyor", 5000);
    showControls();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { keepAwake(); tickClock(); refresh(true); }
  });

  // AMOLED ekranda yazıların iz bırakmaması için içerik birkaç dakikada bir birkaç piksel kayar.
  function shift() {
    const x = Math.round((Math.random() * 2 - 1) * 6), y = Math.round((Math.random() * 2 - 1) * 6);
    $("stage").style.transform = "translate(" + x + "px," + y + "px)";
  }

  let lastBalkon = 0;
  function refresh(force) {
    const now = Date.now();
    if (force || now - lastBalkon > 10 * 60000) { lastBalkon = now; loadBalkon(); }
    if (force || now - ecmwfAt > 60 * 60000) { ecmwfAt = now; loadEcmwf(); }
  }

  // Sayfa günlerce açık kalır: her sabah 05:00 civarı, bağlantı varsa sayfayı tazeler (yeni içerik ve kod gelsin).
  let loadedDay = dayKey(Date.now());
  async function dailyReload() {
    const today = dayKey(Date.now());
    if (today === loadedDay || Number(parts(Date.now()).hour) < 5) return;
    try {
      const r = await fetch(location.pathname + "?ping=" + Date.now(), { cache: "no-store" });
      if (r.ok) location.reload();
    } catch (_) { /* bağlantı yoksa yarın tekrar denenir */ }
  }

  setInterval(() => {
    tickClock();
    if (todayKey() !== shownDay) { offset = 0; renderBuilding(); renderDays(); }
    refresh(false);
    dailyReload();
  }, 20000);
  setInterval(shift, 4 * 60000);
  matchMedia("(orientation: portrait)").addEventListener("change", renderDays);

  tickClock();
  renderBuilding();
  loadPhotos();
  refresh(true);
  keepAwake().then(ok => { if (!ok) hint("Ekranın açık kalması için bir kez dokun", 6000); });
})();
