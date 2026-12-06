// Radar kartı: RainViewer radar kareleri (geçmiş + kısa vadeli tahmin) Leaflet üzerinde, İstanbul merkezli.
(function (root) {
  "use strict";
  const CENTER = [41.090595, 28.943603];
  const INDEX_URL = "https://api.rainviewer.com/public/weather-maps.json";
  const BASEMAP = "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
  const RADAR_MAX_ZOOM = 7; // RainViewer 2026'dan beri en fazla z7 karo verir
  const FRAME_MS = 700, REFRESH_MS = 5 * 60000;

  // weather-maps.json → sıralı kareler. Geçmiş + tahmin; geçersiz kayıtlar atılır.
  function frames(index) {
    const radar = index && index.radar;
    if (!radar) return [];
    const host = typeof index.host === "string" && /^https:\/\//.test(index.host) ? index.host.replace(/\/$/, "") : "https://tilecache.rainviewer.com";
    const pick = (list, nowcast) => (Array.isArray(list) ? list : [])
      .filter(f => f && Number.isFinite(f.time) && typeof f.path === "string" && /^\/v2\/radar\/[\w-]+$/.test(f.path))
      .map(f => ({ time: f.time * 1000, path: f.path, host, nowcast }));
    return [...pick(radar.past, false), ...pick(radar.nowcast, true)].sort((a, b) => a.time - b.time);
  }

  // Renk şeması 2 (Universal Blue), yumuşatma 1, kar 1.
  function tileUrl(frame) {
    return frame.host + frame.path + "/256/{z}/{x}/{y}/2/1_1.png";
  }

  const clockFmt = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  function label(frame, nowMs) {
    const mins = Math.round((frame.time - nowMs) / 60000);
    const when = clockFmt.format(new Date(frame.time));
    if (frame.nowcast) return when + " · tahmin (+" + Math.max(0, mins) + " dk)";
    return when + " · " + (mins > -2 ? "şimdi" : Math.abs(mins) + " dk önce");
  }
  // Son gerçek (geçmiş) karenin yaşı: bayat radar uyarısı için.
  function staleMinutes(list, nowMs) {
    const past = list.filter(f => !f.nowcast);
    return past.length ? Math.round((nowMs - past[past.length - 1].time) / 60000) : null;
  }

  root.IstanbulHavasiRadar = { frames, tileUrl, label, staleMinutes };

  if (typeof document === "undefined" || !document.getElementById) return;
  const section = document.getElementById("radar");
  if (!section) return;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (root.L) { resolve(); return; }
      const s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("Leaflet yüklenemedi"));
      document.head.appendChild(s);
    });
  }
  function loadStyle(href) {
    if (document.querySelector('link[href="' + href + '"]')) return;
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href; document.head.appendChild(l);
  }

  let map, layers = [], list = [], current = 0, timer = 0, playing = false, status;
  const $ = id => document.getElementById(id);

  function show(index) {
    if (!list.length) return;
    current = (index + list.length) % list.length;
    layers.forEach((layer, i) => layer.setOpacity(i === current ? 0.75 : 0));
    $("radar-time").textContent = label(list[current], Date.now());
    $("radar-slider").value = String(current);
  }
  function play(on) {
    playing = on;
    clearInterval(timer);
    $("radar-play").textContent = on ? "❚❚ Durdur" : "▶ Oynat";
    if (on) timer = setInterval(() => show(current + 1), FRAME_MS);
  }

  function setFrames(next) {
    layers.forEach(layer => map.removeLayer(layer));
    list = next;
    layers = list.map(frame => root.L.tileLayer(tileUrl(frame), { opacity: 0, maxNativeZoom: RADAR_MAX_ZOOM, maxZoom: 11, tileSize: 256, zIndex: 5, attribution: "" }).addTo(map));
    const slider = $("radar-slider");
    slider.max = String(Math.max(0, list.length - 1));
    // Açılışta en son gerçek kare (tahmin değil) gösterilir.
    const lastPast = list.map(f => f.nowcast).lastIndexOf(false);
    show(lastPast < 0 ? list.length - 1 : lastPast);
    const stale = staleMinutes(list, Date.now());
    status.textContent = stale !== null && stale > 30 ? "Radar görüntüsü " + stale + " dakika eski; gösterilen kare güncel olmayabilir." : "";
  }

  async function refresh() {
    try {
      const response = await fetch(INDEX_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const next = frames(await response.json());
      if (!next.length) throw new Error("Kare yok");
      const wasPlaying = playing;
      setFrames(next);
      if (wasPlaying) play(true);
    } catch (error) {
      if (!list.length) status.textContent = "Radar görüntüsü şu an alınamıyor. Birazdan yeniden denenecek.";
    }
  }

  async function start() {
    const body = $("radar-body");
    status = $("radar-status");
    try {
      loadStyle("/vendor/leaflet/leaflet.css?v=1.9.4");
      await loadScript("/vendor/leaflet/leaflet.js?v=1.9.4");
    } catch (error) {
      status.textContent = "Harita bileşeni yüklenemedi.";
      return;
    }
    const L = root.L;
    body.hidden = false;
    map = L.map("radar-map", { center: CENTER, zoom: 8, minZoom: 6, maxZoom: 11, zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    L.tileLayer(BASEMAP, { subdomains: "abcd", maxZoom: 19, attribution: "© OpenStreetMap · © CARTO · Radar: RainViewer" }).addTo(map);
    L.circleMarker(CENTER, { radius: 6, color: "#fff", weight: 2, fillColor: "#2e8bff", fillOpacity: 1 }).addTo(map).bindTooltip("İstanbul (Eyüpsultan)");
    $("radar-play").addEventListener("click", () => play(!playing));
    $("radar-slider").addEventListener("input", event => { play(false); show(Number(event.target.value)); });
    await refresh();
    const still = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (list.length && !still) play(true);
    setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
    // Sekme gizliyken animasyon boşa dönmesin.
    document.addEventListener("visibilitychange", () => { if (document.hidden && playing) play(false); });
  }

  if ("IntersectionObserver" in root) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { observer.disconnect(); start(); }
    }, { rootMargin: "300px 0px" });
    observer.observe(section);
  } else start();
})(typeof window !== "undefined" ? window : globalThis);
