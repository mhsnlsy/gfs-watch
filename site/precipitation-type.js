// One fixed snow / sleet / rain rule shared by every site-wide weather alert.
(function (root) {
  "use strict";
  // Rain whenever the 2 m temperature is not below 3.2 °C (user rule, site-wide, 2026-12-11):
  // no snow or sleet label at T2m >= 3.2 °C, whatever the wet-bulb or snow level says.
  // Below 3.2 °C: snow when wet-bulb <= 0.9 °C, otherwise sleet (karla karışık / sulu kar).
  // Ground settling from 2 m temperature:
  // snow sticks when the 2 m temperature is 0.7 °C or below; it sticks a little ("light")
  // when the 2 m temperature is 3.0 °C or below and the 10 m wind is 10 km/h or more.
  const RAIN_SURFACE_MIN_C = 3.2;
  const SNOW_WET_BULB_MAX_C = 0.9;
  const LEGACY_SLEET_WET_BULB_MAX_C = 3.5; // only used when the 2 m temperature is missing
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
    // 2 m temperature >= 3.2 °C is always rain; below that, wet-bulb decides snow vs sleet.
    // 2 m temperature also decides settling.
    // Values are compared at the 0.1 °C precision the site displays.
    const warmSurface = surface !== null && tenth(surface) >= RAIN_SURFACE_MIN_C;
    if (wetBulb === null && !warmSurface) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false, settling: "none" };
    }
    let category;
    if (warmSurface) category = "rain";
    else if (tenth(wetBulb) <= SNOW_WET_BULB_MAX_C) category = "snow";
    else if (surface !== null || wetBulb <= LEGACY_SLEET_WET_BULB_MAX_C) category = "mixed";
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
    rainSurfaceMinC: RAIN_SURFACE_MIN_C,
    snowWetBulbMaxC: SNOW_WET_BULB_MAX_C,
    settlingSurfaceMaxC: SETTLING_SURFACE_MAX_C,
    settlingLightSurfaceMaxC: SETTLING_LIGHT_SURFACE_MAX_C,
    settlingLightWindMinKmh: SETTLING_LIGHT_WIND_MIN_KMH
  });
})(typeof window !== "undefined" ? window : globalThis);
