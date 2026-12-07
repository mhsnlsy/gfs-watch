// One fixed snow / sleet / rain rule shared by every site-wide weather alert.
(function (root) {
  "use strict";
  // Snow when wet-bulb <= 0.9 °C. Ground settling from 2 m temperature:
  // snow sticks when the 2 m temperature is 0.7 °C or below; it sticks a little ("light")
  // when the 2 m temperature is 3.0 °C or below and the 10 m wind is 10 km/h or more.
  const SNOW_WET_BULB_MAX_C = 0.9;
  const SETTLING_SURFACE_MAX_C = 0.7;
  const SETTLING_LIGHT_SURFACE_MAX_C = 3.0;
  const SETTLING_LIGHT_WIND_MIN_KMH = 10;
  function tenth(value) { return Math.round(value * 10) / 10; }
  function number(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
      ? Number(value) : null;
  }
  function classify(precipitationMm, temperature2mC, wetBulbC, windKmh) {
    const precipitation = number(precipitationMm);
    const surface = number(temperature2mC);
    const wetBulb = number(wetBulbC);
    const wind = number(windKmh);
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
      if (tenth(surface) <= SETTLING_SURFACE_MAX_C) settling = "sticks";
      else if (tenth(surface) <= SETTLING_LIGHT_SURFACE_MAX_C && wind !== null && wind >= SETTLING_LIGHT_WIND_MIN_KMH) settling = "light";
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
    settlingLightSurfaceMaxC: SETTLING_LIGHT_SURFACE_MAX_C,
    settlingLightWindMinKmh: SETTLING_LIGHT_WIND_MIN_KMH
  });
})(typeof window !== "undefined" ? window : globalThis);
