// Baraj doluluk kartı: İSKİ'nin genel oranı (data/istanbul-baraj-doluluk.json, günde üç kez yenilenir).
(function () {
  "use strict";
  const card = document.getElementById("baraj-card");
  if (!card) return;
  fetch("./data/istanbul-baraj-doluluk.json?t=" + Math.floor(Date.now() / 600000), { cache: "no-store" })
    .then(r => r.ok ? r.json() : null)
    .then(doc => {
      const percent = doc && doc.percent, when = new Date(doc && doc.source_updated_at);
      if (typeof percent !== "number" || !Number.isFinite(when.getTime())) return;
      document.getElementById("baraj-value").textContent =
        "%" + percent.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      document.getElementById("baraj-note").textContent = "Kaynak: İSKİ · son güncelleme " +
        when.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
      card.hidden = false;
    })
    .catch(() => {});
})();
