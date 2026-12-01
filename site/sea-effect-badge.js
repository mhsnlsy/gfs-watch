// Deniz etkili yağış rozeti — canlı gözlem panosu
// Kara sıcaklığı < SST ve Karayel/Yıldız/Poyraz hakimse görünür.
(function() {
  "use strict";
  const BADGE_ID = "sea-effect-precip-badge";
  const SST_URL = "/data/istanbul-north-sst.json";
  const WIND_MIN = 10.5; // the wind must be stronger than this (km/h)
  // Refreshed twice a day; after two days without a refresh the value is not used.
  const SST_MAX_AGE_MS = 48 * 3600000;

  function ensureBadge() {
    let el = document.getElementById(BADGE_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BADGE_ID;
      el.className = "delta-badge";
      el.hidden = true;
      el.style.cssText = "background:#1e3a5f;color:#7dd3fc;border-color:#38bdf8;display:inline-flex;width:fit-content;max-width:100%;align-self:flex-start;margin:6px 0;";
      el.textContent = "Deniz etkili yağış olabilir";
      // Keep the sea-effect notice inside the live forecast stack:
      // directly below the MeteoPT GFS message and before the statistics/history.
      const host = document.getElementById("weather-alerts-sea-effect") || document.getElementById("rain-brief");
      if (host) host.appendChild(el);
      else {
        const alert = document.getElementById("station-alert");
        if (alert && alert.parentNode) alert.parentNode.insertBefore(el, alert.nextSibling);
        else document.body.appendChild(el);
      }
    }
    return el;
  }

  let sst = null, sstReadAt = 0;
  function usable(data) {
    // No fresh sea temperature means no badge; never assume a default value.
    if (!data || data.schema !== "istanbul-north-sst.v1") return null;
    const value = data.average_c;
    const fresh = time => Date.now() - Date.parse(time) <= SST_MAX_AGE_MS;
    return typeof value === "number" && Number.isFinite(value) &&
      fresh(data.updated_at_utc) && fresh(data.valid_at_utc) ? data : null;
  }

  async function loadSst() {
    if (sst && Date.now() - sstReadAt < 3600000) return usable(sst);
    try {
      const r = await fetch(SST_URL + "?v=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return usable(sst);
      sst = usable(await r.json());
      sstReadAt = Date.now();
      return sst;
    } catch (_) {
      return usable(sst);
    }
  }

  // Karayel (NW), Yıldız (N) and Poyraz (NE) with their neighbouring points,
  // as compass codes or as the Turkish names used on the station card.
  const NORTHERLY = new Set(["N", "NNW", "NW", "WNW", "NNE", "NE", "ENE",
    "KARAYEL", "POYRAZ", "YILDIZ",
    "KUZEY", "KUZEYBATI", "KUZEYDOĞU", "KUZEY-KUZEYBATI", "KUZEY-KUZEYDOĞU",
    "BATI-KUZEYBATI", "DOĞU-KUZEYDOĞU"].map(normalise));

  function normalise(text) {
    return String(text || "").trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, "-");
  }

  function isNortherly(direction) {
    // Exact match: a substring test would also accept "GÜNEY" (contains N).
    return NORTHERLY.has(normalise(direction));
  }

  function checkAndShow() {
    const badge = ensureBadge();
    const tempEl = document.getElementById("temperature");
    const windEl = document.getElementById("wind");
    const dirEl = document.getElementById("wind-direction");
    if (!tempEl || !windEl || !dirEl) return;

    // The card prints Turkish decimals ("10,4°").
    const reading = el => parseFloat((el.textContent || "").replace(",", ".").replace(/[^\d.-]/g, ""));
    const landTemp = reading(tempEl);
    const windSpeed = reading(windEl);
    const direction = (dirEl.textContent || "").trim();

    loadSst().then(sea => {
      const show = !!sea && Number.isFinite(landTemp) && landTemp < sea.average_c &&
                   Number.isFinite(windSpeed) && windSpeed > WIND_MIN &&
                   isNortherly(direction);
      badge.hidden = !show;
      const warningRow = document.getElementById("weather-alerts-sea-effect");
      if (warningRow) warningRow.hidden = !show;
      badge.title = sea ? "Kuzey kıyısı deniz suyu " +
        sea.average_c.toLocaleString("tr-TR", { minimumFractionDigits: 1 }) +
        " °C · Open-Meteo / Copernicus Marine" : "";
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(checkAndShow, 800));
  } else {
    setTimeout(checkAndShow, 800);
  }

  // Re-check even when the card text stays the same, so a refreshed or expired
  // sea temperature takes effect on an open page.
  setInterval(checkAndShow, 10 * 60000);

  const observer = new MutationObserver(() => setTimeout(checkAndShow, 200));
  const card = document.querySelector(".station-card");
  if (card) observer.observe(card, { childList: true, subtree: true, characterData: true });
})();
