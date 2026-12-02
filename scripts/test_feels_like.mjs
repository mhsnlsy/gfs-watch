// "Hissedilen" rule: Australian apparent temperature from 10 to 27 C, wind chill below
// (fading in 10 -> 8 C), heat index above (fading in 27 -> 29 C). One implementation in the
// station worker, identical copies in the home and Köy pages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { feelsLike } from "../station-worker/src/feels-like.js";

const extract = (file, from) => {
  const text = readFileSync(new URL(file, import.meta.url), "utf8");
  const start = text.indexOf("/* feels-like:start */");
  const end = text.indexOf("/* feels-like:end */");
  assert.ok(start >= 0 && end > start, file + " carries the feels-like markers");
  return new Function(text.slice(start, end).replace(from, "function feelsLike") + "\nreturn feelsLike;")();
};
const copies = {
  home: extract("../site/home-app.js", "function calculateFeelsLike"),
  koy: extract("../site/koy.js", "function feelsLike")
};

// 1) every copy gives the same number over a wide grid
for (let t = -20; t <= 45; t += 0.5) for (const rh of [10, 40, 45, 60, 90, 100])
  for (const wind of [0, 3, 5, 8, 12, 25, 60]) {
    const expected = feelsLike(t, rh, wind);
    for (const [name, fn] of Object.entries(copies))
      assert.equal(fn(t, rh, wind), expected, `${name} copy differs at ${t}C ${rh}% ${wind}km/h`);
  }

// 2) reference values
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} not within ${tolerance} of ${expected}`);
near(feelsLike(18, 60, 0), 18.1, 0.15, "mild calm");
near(feelsLike(18, 60, 10), 16.1, 0.15, "mild breeze");
near(feelsLike(0, 70, 20), -5.2, 0.3, "wind chill 0 C / 20 km/h");   // US/Canada wind chill
near(feelsLike(-10, 70, 30), -19.5, 0.8, "wind chill -10 C / 30 km/h");
near(feelsLike(5, 80, 2), 5, 0.01, "cold and calm shows the air temperature");
near(feelsLike(35, 50, 5), 41.6, 1.5, "heat index 35 C / 50 %");
assert.ok(feelsLike(33, 80, 5) > 33, "hot and humid feels hotter than the air");
assert.equal(feelsLike(NaN, 50, 5), null);

// 3) no jumps: sweeping temperature, wind or humidity moves the result smoothly
for (const [rh, wind] of [[40, 0], [60, 6], [60, 20], [90, 12], [30, 40]]) {
  let previous = feelsLike(-20, rh, wind);
  for (let t = -19.9; t <= 27; t += 0.1) {
    const value = feelsLike(t, rh, wind);
    assert.ok(Math.abs(value - previous) < 0.45, `jump at ${t.toFixed(1)}C ${rh}% ${wind}km/h: ${previous} -> ${value}`);
    previous = value;
  }
}
for (const t of [-5, 5, 9, 15, 28, 33]) {
  let previous = feelsLike(t, 60, 0);
  for (let wind = 0.5; wind <= 60; wind += 0.5) {
    const value = feelsLike(t, 60, wind);
    assert.ok(Math.abs(value - previous) < 0.8, `wind jump at ${t}C ${wind}km/h`);
    previous = value;
  }
}
for (const t of [5, 15, 30]) {
  let previous = feelsLike(t, 0, 5);
  for (let rh = 1; rh <= 100; rh += 1) {
    const value = feelsLike(t, rh, 5);
    assert.ok(Math.abs(value - previous) < 0.6, `humidity jump at ${t}C ${rh}%`);
    previous = value;
  }
}
// Switching points: stepping across a threshold moves the value by no more than the local slope.
for (const edge of [8, 10, 27, 29]) for (const [rh, wind] of [[45, 6], [60, 15], [90, 3], [30, 30]]) {
  const below = feelsLike(edge - 0.05, rh, wind), above = feelsLike(edge + 0.05, rh, wind);
  assert.ok(Math.abs(above - below) < 0.5, `step across ${edge}C at ${rh}% ${wind}km/h: ${below} -> ${above}`);
}
// wind never warms
for (const t of [-5, 8, 15, 25, 31]) assert.ok(feelsLike(t, 60, 30) <= feelsLike(t, 60, 0) + 0.01, `wind cools at ${t}C`);

console.log("Feels-like: one rule in worker, home and Köy; reference values and smoothness passed.");
