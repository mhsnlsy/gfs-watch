// Heavy ("kuvvetli") precipitation warning shared by the home page and the Köy page. Source: ECMWF only.
// Rain: MGM "kuvvetli yağış" is 21 mm per 12 h, split here into four 3-hour slices = 5.25 mm per 3 h.
// Snow / sleet: 0.5 mm per 3 h (low on purpose: sea-effect precipitation is light). A 6-hour ECMWF step scales the
// 3-hour threshold by 2.
(function (root) {
  "use strict";
  const RAIN_MM_PER_3H = 5.25;
  const SNOW_MM_PER_3H = 0.5;
  function thresholdMm(kind, hours) {
    const base = kind === "snow" || kind === "mixed" ? SNOW_MM_PER_3H : RAIN_MM_PER_3H;
    return base * Math.max(Number(hours) || 3, 3) / 3;
  }
  // intervals: [{start,end,mm,hours,kind}] on the table clock; clockNow on the same clock.
  // Returns the earliest slice (active or upcoming) that reaches its threshold, or null.
  function find(intervals, clockNow) {
    const ordered = (intervals || []).filter(x => x && x.end > clockNow && Number.isFinite(x.mm)).sort((a, b) => a.start - b.start);
    for (const slice of ordered) {
      const threshold = thresholdMm(slice.kind, slice.hours);
      if (slice.mm >= threshold) return { slice, threshold, active: slice.start <= clockNow };
    }
    return null;
  }
  function numberTR(value, digits) {
    return Number(value).toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: digits });
  }
  // whenText is "Şu anda" or "<label> itibarıyla" built by the caller with its own clock labels.
  function sentence(hit, whenText) {
    const word = hit.slice.kind === "snow" ? "kar" : hit.slice.kind === "mixed" ? "sulu kar" : "yağış";
    return "Kuvvetli " + word + " uyarısı: " + String(whenText).trim() + " " + numberTR(hit.slice.mm, 2) + " mm / " + hit.slice.hours +
      " saat (" + numberTR(hit.threshold, 2) + " mm ve üzeri) tahmin ediliyor.";
  }
  root.GFSHeavyRain = { RAIN_MM_PER_3H, SNOW_MM_PER_3H, thresholdMm, find, sentence };
})(typeof window !== "undefined" ? window : globalThis);
