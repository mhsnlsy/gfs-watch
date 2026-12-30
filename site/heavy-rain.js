// Precipitation warning shared by the home page and the Köy page. Source: ECMWF only.
// Rain: MGM "kuvvetli yağış" is 21 mm per 12 h, split here into four 3-hour slices = 5.25 mm per 3 h.
// Snow / sleet: 0.5 mm per 3 h is "hafif" (low on purpose: sea-effect precipitation is light); the same 5.25 mm per 3 h
// that makes rain "kuvvetli" makes snow "kuvvetli", so a heavy fall is never labelled light.
// Only 3-hour ECMWF steps (about the first 6 days) can warn; the coarser 6-hour steps beyond them never do.
(function (root) {
  "use strict";
  const RAIN_MM_PER_3H = 5.25;
  const SNOW_MM_PER_3H = 0.5;
  const MAX_STEP_HOURS = 3;
  const isSnowKind = kind => kind === "snow" || kind === "mixed";
  const scale = hours => Math.max(Number(hours) || 3, 3) / 3;
  // Lowest threshold at which a warning starts for this kind.
  function thresholdMm(kind, hours) {
    return (isSnowKind(kind) ? SNOW_MM_PER_3H : RAIN_MM_PER_3H) * scale(hours);
  }
  // Threshold of the "kuvvetli" level for this kind.
  function heavyThresholdMm(hours) {
    return RAIN_MM_PER_3H * scale(hours);
  }
  // intervals: [{start,end,mm,hours,kind}] on the table clock; clockNow on the same clock.
  // Returns the earliest slice (active or upcoming) that reaches a warning threshold, or null.
  // level is "heavy" (kuvvetli) or "light" (hafif; snow and sleet only).
  function find(intervals, clockNow) {
    const ordered = (intervals || []).filter(x => x && x.end > clockNow && Number.isFinite(x.mm) && Number(x.hours) <= MAX_STEP_HOURS).sort((a, b) => a.start - b.start);
    for (const slice of ordered) {
      const heavy = heavyThresholdMm(slice.hours);
      const low = thresholdMm(slice.kind, slice.hours);
      if (slice.mm >= low) {
        const level = slice.mm >= heavy ? "heavy" : "light";
        return { slice, level, threshold: level === "heavy" ? heavy : low, active: slice.start <= clockNow };
      }
    }
    return null;
  }
  function numberTR(value, digits) {
    return Number(value).toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: digits });
  }
  // whenText is "Şu anda" or "<label> itibarıyla" built by the caller with its own clock labels.
  function sentence(hit, whenText) {
    const word = hit.slice.kind === "snow" ? "kar" : hit.slice.kind === "mixed" ? "sulu kar" : "yağış";
    const level = hit.level === "light" ? "Hafif" : "Kuvvetli";
    return level + " " + word + " uyarısı: " + String(whenText).trim() + " " + numberTR(hit.slice.mm, 2) + " mm / " + hit.slice.hours +
      " saat (" + numberTR(hit.threshold, 2) + " mm ve üzeri) tahmin ediliyor.";
  }
  root.GFSHeavyRain = { RAIN_MM_PER_3H, SNOW_MM_PER_3H, thresholdMm, heavyThresholdMm, find, sentence };
})(typeof window !== "undefined" ? window : globalThis);
