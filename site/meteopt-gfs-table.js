(() => {
  "use strict";
  const ROOT = "meteopt-gfs-table";
  // The homepage MeteoPT table uses the canonical F180-ready payload.
  // This is the same MeteoPT GFS run, not a second forecast source.
  const API_BASE = () => String(window.ISTANBUL_GFS_API_BASE || window.location.origin || "").replace(/\/+$/, "");
  const DATA_URL = () => API_BASE() + "/gfs/latest";
  const DATA_URL_FALLBACK = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest";
  async function fetchForecast() {
    const urls = [DATA_URL()];
    if (urls[0] !== DATA_URL_FALLBACK) urls.push(DATA_URL_FALLBACK);
    let lastError = null;
    for (const url of urls) {
      try {
        const response = await fetch(url + (url.includes("?") ? "&" : "?") + "meteopt-table-f180=" + Date.now(), {
          cache: "no-store",
          mode: url.startsWith(window.location.origin) ? "same-origin" : "cors"
        });
        if (!response.ok) {
          lastError = new Error("F180 HTTP " + response.status);
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("F180 verisi alınamadı.");
  }
  const $ = (id) => document.getElementById(id);
  const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const number = (value) => finite(value) ? Number(value) : null;

  function snowlnTextColor(value) {
    // One distinct colour band per 100 m; 0 m starts purple.
    // The 0–5000 m ramp traverses purple, blue, cyan, green, yellow,
    // orange, red and pink. Values above 5000 m use the final tone.
    const band = Math.max(0, Math.min(50, Math.floor(Number(value) / 100)));
    const hue = (270 - band * 6 + 360) % 360;
    return "hsl(" + hue + " 78% 72%)";
  }

  function dewpointTextColor(value) {
    // High-contrast Dew Point palette: zero is unmistakably purple.
    // Any positive displayed tenth immediately switches to vivid blue;
    // negative values stay in the red family.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const roundedTenth = Math.round(v * 10) / 10;
    if (roundedTenth === 0) return "rgb(192,132,252)";

    const stops = v < 0 ? [
      [-30, [153, 27, 27]],
      [-20, [185, 28, 28]],
      [-10, [220, 38, 38]],
      [-5,  [239, 68, 68]],
      [-1,  [248, 113, 113]],
      [-0.1,[252, 165, 165]]
    ] : [
      [0.1, [37, 99, 235]],    // vivid royal blue, clearly separate from purple
      [5,   [14, 165, 233]],   // sky blue
      [10,  [6, 182, 212]],    // cyan
      [15,  [20, 184, 166]],   // turquoise
      [20,  [34, 197, 94]],    // green
      [25,  [132, 204, 22]],   // lime
      [30,  [234, 179, 8]],    // yellow
      [35,  [249, 115, 22]],   // orange
      [40,  [220, 38, 38]]     // red
    ];

    if (v < 0 && v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v > 0 && v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";

    if (v < 0) {
      for (let i = 1; i < stops.length; i++) {
        const [upperValue, upperColor] = stops[i];
        const [lowerValue, lowerColor] = stops[i - 1];
        if (v <= upperValue) {
          const t = (v - lowerValue) / (upperValue - lowerValue);
          const rgb = lowerColor.map((channel, index) =>
            Math.round(channel + (upperColor[index] - channel) * t)
          );
          return "rgb(" + rgb.join(",") + ")";
        }
      }
      return "rgb(252,165,165)";
    }

    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "rgb(220,38,38)";
  }
  function t850TextColor(value) {
    // Dedicated upper-air temperature palette, anchored at -10 °C purple.
    // Colder air moves through blue; warmer air moves through violet, pink,
    // orange and progressively deeper red.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [-40, [30, 58, 138]],
      [-30, [37, 99, 235]],
      [-20, [59, 130, 246]],
      [-15, [96, 165, 250]],
      [-12, [129, 140, 248]],
      [-10, [192, 132, 252]],
      [-8,  [216, 180, 254]],
      [-5,  [232, 121, 249]],
      [0,   [244, 114, 182]],
      [5,   [251, 146, 60]],
      [10,  [239, 68, 68]],
      [15,  [185, 28, 28]],
      [20,  [127, 29, 29]]
    ];
    if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";
    for (let i = 1; i < stops.length; i++) {
      const [upperValue, upperColor] = stops[i];
      const [lowerValue, lowerColor] = stops[i - 1];
      if (v <= upperValue) {
        const t = (v - lowerValue) / (upperValue - lowerValue);
        const rgb = lowerColor.map((channel, index) =>
          Math.round(channel + (upperColor[index] - channel) * t)
        );
        return "rgb(" + rgb.join(",") + ")";
      }
    }
    return "rgb(192,132,252)";
  }

  function metricTextColor(field, value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (field === "dewpoint") return dewpointTextColor(v);
    if (field === "t850") return t850TextColor(v);
    let min, max, hueStart, hueEnd;

    // Each remaining column has its own physically intuitive colour progression.
    if (field === "t2m") {
      min = -10; max = 35; hueStart = 220; hueEnd = 5;       // cold blue → warm red
    } else if (field === "precip") {
      if (v <= 0) return "hsl(205 18% 68%)";
      min = 0.1; max = 40; hueStart = 205; hueEnd = 285;     // blue → cyan → green → yellow → orange → purple
    } else if (field === "wind") {
      min = 0; max = 70; hueStart = 205; hueEnd = 5;         // blue → cyan → green → yellow → orange → red
    } else if (field === "rh2m") {
      min = 0; max = 100; hueStart = 28; hueEnd = 210;       // dry orange → green → humid blue
    } else {
      return "";
    }

    const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
    const hue = hueStart + (hueEnd - hueStart) * t;
    return "hsl(" + hue.toFixed(1) + " 78% 72%)";
  }


  function display(value, digits = 1) {
    return value === null ? "—" : value.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function dewpoint(temp, humidity) {
    if (temp === null || humidity === null || humidity <= 0 || humidity > 100) return null;
    const a = 17.62;
    const b = 243.12;
    const gamma = Math.log(humidity / 100) + (a * temp) / (b + temp);
    const result = (b * gamma) / (a - gamma);
    return Number.isFinite(result) ? result : null;
  }

  function valueCell(value, field, digits = 1) {
    if (value === null) return '<span class="meteopt-value">—</span>';
    const textColor = field === "snowln" ? snowlnTextColor(value) : metricTextColor(field, value);
    return '<span class="meteopt-value" style="color:' + textColor + '">' + display(value, digits) + '</span>';
  }

  function windValueCell(speed, direction, digits = 0) {
    if (speed === null) return '<span class="meteopt-value">—</span>';
    const textColor = metricTextColor("wind", speed);
    const rawBearing = direction === null ? NaN : Number(direction);
    const bearing = Number.isFinite(rawBearing) ? ((rawBearing % 360) + 360) % 360 : null;
    // Meteorological direction is where wind comes FROM; show where it travels.
    const travel = bearing === null ? null : (bearing + 180) % 360;
    const arrow = travel === null
      ? ""
      : '<span class="meteopt-wind-arrow" style="--wind-angle:' + travel + 'deg" title="Rüzgârın gidiş yönü ' + Math.round(travel) + '°" aria-label="Rüzgârın gidiş yönü ' + Math.round(travel) + '°">↑</span>';
    return '<span class="meteopt-value meteopt-wind-value" style="color:' + textColor + '">' + display(speed, digits) + arrow + '</span>';
  }

  function dateLabel(point, runId, step) {
    const rawDate = point && point.valid_time_utc
      ? new Date(point.valid_time_utc)
      : new Date(new Date(runId).getTime() + step * 3600000);

    if (!Number.isFinite(rawDate.getTime())) return "—";

    // MeteoPT table convention: valid timestamp is shifted back 3h, then
    // displayed as English abbreviated weekday + day + month + hour in TSİ.
    // Example: Wed 11 Nov 15 TSİ
    const date = new Date(rawDate.getTime() - 3 * 3600000);

    const datePart = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Istanbul",
      weekday: "short",
      day: "numeric",
      month: "short"
    }).format(date);

    const hour = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Istanbul",
      hour: "2-digit",
      hourCycle: "h23"
    }).format(date);

    return datePart + " " + hour + " TSİ";
  }

  function render(document) {
    const body = $("meteopt-table-body");
    if (!body) return;

    const points = Array.isArray(document.forecast_6_hourly)
      ? document.forecast_6_hourly
      : [];

    // Show all 3-hourly forecast steps from the F180-ready MeteoPT payload.
    const pointsThrough180h = points.filter(point => {
      const step = Number(point.forecast_hour);
      return Number.isFinite(step) && step > 0 && step <= 180 && step % 3 === 0;
    });

    const pointByHour = new Map(points.map(point => [Number(point.forecast_hour), point]));
    const rows = [];
    const hours = pointsThrough180h
      .map(point => ({ step: Number(point.forecast_hour), point }))
      .sort((a, b) => a.step - b.step);

    for (const item of hours) {
      if (!Number.isFinite(item.step) || item.step <= 0 || item.step > 180) continue;

      const point = item.point || pointByHour.get(item.step) || null;
      const wind10 = point ? number(point.wind_speed_10m_kmh) : null;
      const wind10Direction = point ? number(point.wind_direction_10m_deg) : null;
      const wind850 = point ? number(point.wind_speed_850hpa_kmh) : null;
      const wind850Direction = point ? number(point.wind_direction_850hpa_deg) : null;
      const precip = point ? number(point.precipitation_6h_mm) : null;
      const temp2 = point ? number(point.temperature_2m_c) : null;
      const rh2m = point ? number(point.humidity_2m_percent) : null;
      const temp850 = point ? number(point.temperature_850hpa_c) : null;
      const snowln = point ? number(point.snowln) : null;

      const values = [
        valueCell(temp2, "t2m"),
        valueCell(precip, "precip"),
        windValueCell(wind10, wind10Direction, 0),
        valueCell(temp850, "t850"),
        windValueCell(wind850, wind850Direction, 0),
        valueCell(rh2m, "rh2m", 0),
        valueCell(dewpoint(temp2, rh2m), "dewpoint"),
        valueCell(snowln, "snowln", 0)
      ];

      rows.push(
        '<tr><td>' + item.step + '</td><td>' + dateLabel(point, document.run_id_utc, item.step) +
        '</td>' + values.map(value => '<td>' + value + '</td>').join("") + '</tr>'
      );
    }

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">Bu GFS çıktısında tablo satırı bulunamadı.</td></tr>';
      $("meteopt-table-status").textContent = "Tahmin adımı bulunamadı";
      return;
    }

    body.innerHTML = rows.join("");

    const run = document.run_id_utc ? new Date(document.run_id_utc) : null;
    $("meteopt-table-run").textContent = run && Number.isFinite(run.getTime())
      ? "Run: " + new Intl.DateTimeFormat("en-GB", {
          timeZone: "UTC",
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          hourCycle: "h23"
        }).format(run) + "Z"
      : "GFS döngüsü";

    $("meteopt-table-updated").textContent = document.published_at_utc
      ? "Yayın: " + new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul",
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit"
        }).format(new Date(document.published_at_utc)) + " TSİ"
      : "Yayın zamanı bilinmiyor";

    const stepIntervals = Array.from(new Set(hours.slice(1)
      .map((item, index) => item.step - hours[index].step)
      .filter(interval => Number.isFinite(interval) && interval > 0)))
      .sort((a, b) => a - b);
    const cadenceLabel = stepIntervals.length
      ? stepIntervals.map(interval => interval + " saat").join("/")
      : "model";
    const horizon = hours.reduce((max, item) => Math.max(max, item.step), 0);
    const invalidSteps = hours
      .filter(item => {
        const p = item.point || {};
        return ![
          p.temperature_2m_c,
          p.precipitation_6h_mm,
          p.wind_speed_10m_kmh,
          p.temperature_850hpa_c
        ].some(finite);
      })
      .map(item => item.step);
    const qualityNote = invalidSteps.length
      ? " · " + invalidSteps.length + " geçersiz adım: F" + invalidSteps.join(", F")
      : "";
    const complete = document.f180?.available === true || horizon >= 180;
    $("meteopt-table-status").textContent = complete
      ? rows.length + " adım · " + cadenceLabel + " aralıklı · 180. saate kadar" + qualityNote
      : "Yeni çıktı yükleniyor, şu an " + horizon + ". saate kadar" + qualityNote;
  }

  async function refresh() {
    const status = $("meteopt-table-status");

    try {
      const response = await fetchForecast();
      if (!response.ok) throw new Error("F180 HTTP " + response.status);

      const document = await response.json();

      if (
        !document ||
        document.forecast_source !== "meteopt" ||
        !Array.isArray(document.forecast_6_hourly)
      ) {
        throw new Error("MeteoPT GFS verisi henüz yayınlanmadı.");
      }

      // Render the live payload before publishing the shared event used by
      // the homepage rain badges. Without this call the fetch succeeds but
      // the visible table status never advances beyond its initial state.
      render(document);

      // Publish only the first 72h to the existing rain-badge event so its
      // current consumers keep their original near-term contract.
      const points72 = Array.isArray(document.forecast_6_hourly)
        ? document.forecast_6_hourly.map(point => ({
            modelLead: Number(point.forecast_hour),
            stamp: Date.parse(point.valid_time_utc),
            precipitation_6h_mm: number(point.precipitation_6h_mm)
          })).filter(point =>
            Number.isFinite(point.modelLead) &&
            Number.isFinite(point.stamp) &&
            point.modelLead > 0 &&
            point.modelLead <= 72 &&
            point.modelLead % 3 === 0
          )
        : [];
      window.__METEOPT_F180_DOCUMENT = document;
      window.__METEOPT_F72_DOCUMENT = document;
      window.dispatchEvent(new CustomEvent("meteopt-gfs-f72-updated", {
        detail: { document, points: points72 }
      }));
    } catch (error) {
      if (status) status.textContent = "MeteoPT tablosu yüklenemedi: " + error.message;

      const body = $("meteopt-table-body");
      if (body && !body.querySelector("tr")) {
        body.innerHTML = '<tr><td colspan="10" class="meteopt-table-empty">Veri bekleniyor…</td></tr>';
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh, { once: true });
  } else {
    refresh();
  }

  window.setInterval(() => {
    if (document.visibilityState !== "hidden") refresh();
  }, 300000);
})();