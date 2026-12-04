// One fixed snow / sleet / rain rule shared by every site-wide weather alert.
(function (root) {
  "use strict";
  const SETTLING_SURFACE_MAX_C = 1.5;
  function number(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
      ? Number(value) : null;
  }
  function classify(precipitationMm, temperature2mC, wetBulbC) {
    const precipitation = number(precipitationMm);
    const surface = number(temperature2mC);
    const wetBulb = number(wetBulbC);
    if (precipitation === null) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false };
    }
    if (precipitation <= 0) {
      return { category: "none", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false };
    }
    // Wet-bulb determines precipitation phase; 2 m temperature only determines settling.
    if (wetBulb === null) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false };
    }
    let category;
    if (wetBulb < 1.0) category = "snow";
    else if (wetBulb <= 3.5) category = "mixed";
    else category = "rain";
    return {
      category,
      precipitation,
      temperature2mC: surface,
      wetBulbC: wetBulb,
      sticks: category === "snow" && surface !== null && surface <= SETTLING_SURFACE_MAX_C
    };
  }
  root.IstanbulHavasiPrecipitationRules = Object.freeze({ classify, settlingSurfaceMaxC: SETTLING_SURFACE_MAX_C });
})(typeof window !== "undefined" ? window : globalThis);
