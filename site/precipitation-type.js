// One fixed snow / sleet / rain rule shared by every site-wide weather alert.
(function (root) {
  "use strict";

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
    // A precipitation-type alert is never issued without actual forecast precipitation.
    if (precipitation <= 0) {
      return { category: "none", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false };
    }
    // Both diagnostics are required; missing data must not be guessed as snow or sleet.
    if (surface === null || wetBulb === null) {
      return { category: "unknown", precipitation, temperature2mC: surface, wetBulbC: wetBulb, sticks: false };
    }

    let category;
    if (surface > 3.0 || wetBulb > 3.0) {
      category = "rain";
    } else if (surface >= 0.5 || wetBulb >= 0.5) {
      category = "mixed";
    } else {
      category = "snow";
    }

    return {
      category,
      precipitation,
      temperature2mC: surface,
      wetBulbC: wetBulb,
      sticks: category === "snow" && surface < 0
    };
  }

  root.IstanbulHavasiPrecipitationRules = Object.freeze({ classify });
})(typeof window !== "undefined" ? window : globalThis);
