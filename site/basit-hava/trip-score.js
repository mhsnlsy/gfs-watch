// Gezi uygunluk skoru: yağış, hissedilen sıcaklık, rüzgâr ve bulut. Görüş mesafesi kaynakta olmadığı için dahil değil.
(function (root) {
  "use strict";
  const finite = v => typeof v === "number" && Number.isFinite(v);

  // 0–100 arası skor ve en büyük kesintinin nedeni.
  function score(hour) {
    const losses = [];
    const rain = finite(hour.rain) ? hour.rain : 0;
    if (rain >= 0.05) losses.push(["rain", rain < 0.5 ? 25 : rain < 2 ? 50 : 75]);
    const feels = finite(hour.feels) ? hour.feels : finite(hour.temp) ? hour.temp : null;
    if (feels !== null) {
      if (feels < 15) losses.push(["cold", Math.min(50, (15 - feels) * 3)]);
      else if (feels > 25) losses.push(["heat", Math.min(50, (feels - 25) * 4)]);
    }
    if (finite(hour.wind) && hour.wind > 20) losses.push(["wind", Math.min(35, (hour.wind - 20) * 1.5)]);
    if (finite(hour.cloud) && hour.cloud > 80) losses.push(["cloud", 5]);
    const total = losses.reduce((sum, item) => sum + item[1], 0);
    const worst = losses.reduce((best, item) => (!best || item[1] > best[1] ? item : best), null);
    const key = worst ? worst[0] : "";
    return { value: Math.max(0, Math.round(100 - total)), reason: REASON_TR[key] || "", key };
  }

  // Dil bağımsız etiket anahtarı; metin arayüzde çevrilir.
  function labelKey(value) {
    return value >= 80 ? "great" : value >= 60 ? "good" : value >= 40 ? "ok" : "poor";
  }
  function label(value) {
    return { great: "Çok uygun", good: "Uygun", ok: "İdare eder", poor: "Pek uygun değil" }[labelKey(value)];
  }
  const REASON_TR = { rain: "yağış", cold: "soğuk", heat: "sıcak", wind: "rüzgâr", cloud: "bulut" };

  const mean = list => list.reduce((sum, v) => sum + v, 0) / list.length;

  // Gündüz saatlerinin (08–20 arası) ortalaması; gündüz saati yoksa null.
  function daySummary(hours, hourOf) {
    const day = hours.filter(h => h.isDay && hourOf(h) >= 8 && hourOf(h) < 20);
    if (!day.length) return null;
    const scores = day.map(score);
    const value = Math.round(mean(scores.map(s => s.value)));
    const worst = scores.reduce((best, s) => (!best || s.value < best.value ? s : best), null);
    return { value, label: label(value), labelKey: labelKey(value), reason: worst.value < 60 ? worst.reason : "", reasonKey: worst.value < 60 ? worst.key : "" };
  }

  // Ardışık 3 gündüz saatinin ortalaması en yüksek olan pencere.
  function bestWindow(hours) {
    let best = null;
    for (let i = 0; i + 3 <= hours.length; i += 1) {
      const slice = hours.slice(i, i + 3);
      if (!slice.every(h => h.isDay)) continue;
      if (slice[2].ms - slice[0].ms !== 2 * 3600000) continue;
      const value = Math.round(mean(slice.map(h => score(h).value)));
      if (!best || value > best.value) best = { startMs: slice[0].ms, endMs: slice[2].ms + 3600000, value, label: label(value), labelKey: labelKey(value) };
    }
    return best;
  }

  root.IstanbulHavasiTripScore = Object.freeze({ score, label, labelKey, daySummary, bestWindow });
})(typeof window !== "undefined" ? window : globalThis);
