// Deniz etkili yağış rozeti — canlı gözlem panosu
// Kara sıcaklığı < SST ve Karayel/Yıldız/Poyraz hakimse görünür.
(function() {
  "use strict";
  const BADGE_ID = "sea-effect-precip-badge";
  const SST_URL = "/data/istanbul-north-sst.json";
  const WIND_MIN = 10.5;

  function ensureBadge() {
    let el = document.getElementById(BADGE_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BADGE_ID;
      el.className = "delta-badge";
      el.hidden = true;
      el.style.cssText = "background:#1e3a5f;color:#7dd3fc;border-color:#38bdf8";
      el.textContent = "Deniz etkili yağış etkili olabilir";
      const alert = document.getElementById("station-alert");
      if (alert && alert.parentNode) alert.parentNode.insertBefore(el, alert.nextSibling);
      else document.body.appendChild(el);
    }
    return el;
  }

  async function loadSst() {
    try {
      const r = await fetch(SST_URL + "?v=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return 14.2;
      const data = await r.json();
      return Number(data.average_c) || 14.2;
    } catch (_) {
      return 14.2;
    }
  }

  function isNortherly(cardinal) {
    if (!cardinal) return false;
    const c = String(cardinal).toUpperCase().replace(/[İI]/g, "I");
    return ["N", "NNW", "NW", "WNW", "NNE", "NE", "ENE", "KUZEY", "KARAYEL", "POYRAZ", "YILDIZ"].some(k => c.includes(k));
  }

  function checkAndShow() {
    const badge = ensureBadge();
    const tempEl = document.getElementById("temperature");
    const windEl = document.getElementById("wind");
    const dirEl = document.getElementById("wind-direction");
    if (!tempEl || !windEl || !dirEl) return;

    const landTemp = parseFloat((tempEl.textContent || "").replace(/[^\d.-]/g, ""));
    const windSpeed = parseFloat((windEl.textContent || "").replace(/[^\d.-]/g, ""));
    const direction = (dirEl.textContent || "").trim();

    loadSst().then(sst => {
      const show = Number.isFinite(landTemp) && landTemp < sst &&
                   Number.isFinite(windSpeed) && windSpeed >= WIND_MIN &&
                   isNortherly(direction);
      badge.hidden = !show;
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(checkAndShow, 800));
  } else {
    setTimeout(checkAndShow, 800);
  }

  const observer = new MutationObserver(() => setTimeout(checkAndShow, 200));
  const card = document.querySelector(".station-card");
  if (card) observer.observe(card, { childList: true, subtree: true, characterData: true });
})();
