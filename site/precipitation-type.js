// One fixed snow / sleet / rain rule shared by every site-wide weather alert.
(function (root) {
  "use strict";
  // Snow when wet-bulb <= 0.9 °C. Ground settling from 2 m temperature:
  // below 1.0 °C snow settles a little, below 0.5 °C it starts to stick properly.
  const SNOW_WET_BULB_MAX_C = 0.9;
  const SETTLING_SURFACE_MAX_C = 1.0;
  const SETTLING_START_SURFACE_C = 0.5;
  function tenth(value) { return Math.round(value * 10) / 10; }
  function number(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
      ? Number(value) : null;
  }
  function classify(precipitationMm, temperature2mC, wetBulbC) {
    const precipitation = number(precipitationMm);
    const surface = number(temperature2mC);
    const wetBulb = number(wetBulbC);
    if (precipitation === null) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false, settling: "none" };
    }
    if (precipitation <= 0) {
      return { category: "none", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false, settling: "none" };
    }
    // Wet-bulb determines precipitation phase; 2 m temperature only determines settling.
    // Values are compared at the 0.1 °C precision the site displays.
    if (wetBulb === null) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false, settling: "none" };
    }
    let category;
    if (tenth(wetBulb) <= SNOW_WET_BULB_MAX_C) category = "snow";
    else if (wetBulb <= 3.5) category = "mixed";
    else category = "rain";
    let settling = "none";
    if (category === "snow" && surface !== null) {
      if (tenth(surface) < SETTLING_START_SURFACE_C) settling = "sticks";
      else if (tenth(surface) < SETTLING_SURFACE_MAX_C) settling = "light";
    }
    return {
      category,
      precipitation,
      temperature2mC: surface,
      wetBulbC: wetBulb,
      settling,
      sticks: settling !== "none"
    };
  }
  root.IstanbulHavasiPrecipitationRules = Object.freeze({
    classify,
    snowWetBulbMaxC: SNOW_WET_BULB_MAX_C,
    settlingSurfaceMaxC: SETTLING_SURFACE_MAX_C,
    settlingStartSurfaceC: SETTLING_START_SURFACE_C
  });
})(typeof window !== "undefined" ? window : globalThis);
