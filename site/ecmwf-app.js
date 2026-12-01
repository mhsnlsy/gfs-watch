(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const num = v => typeof v === "number" && Number.isFinite(v);
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[c]));
  const fmt = (v, d=1) => num(v)
    ? Number(v).toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d})
    : "—";

  const COLORS = ["#8ABCE8", "#7DD3D7", "#F1C98B", "#B38BE8"];
  const CYCLE_COLORS = COLORS;
  const PANELS = [
    { id: "temperature", field: "temperature_2m_c", title: "Sıcaklık", unit: "°C" },
    { id: "temperature_850", field: "temperature_850hpa_c", title: "850 hPa sıcaklık", unit: "°C" },
    { id: "precipitation", field: "precipitation_6h_mm", title: "Yağış", unit: "mm / 3 saat" },
    { id: "wind_10m", field: "wind_speed_10m_kmh", title: "10 m rüzgâr hızı", unit: "km/sa" },
  ];
  const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
  const FONT = "system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif";
  // Fallback matches site/version.json until the canonical document loads.
  // This page is a classic script, so the read cannot use await here.
  let APP_VERSION = "1.6.1";
  function versionLabel() {
    return APP_NAME + " v" + APP_VERSION;
  }
  function applyCanonicalVersion(doc) {
    const version = doc && doc.version ? String(doc.version).trim() : "";
    if (!version) return;
    APP_VERSION = version;
    const name = doc.name ? String(doc.name).trim() : "";
    if (name) APP_NAME = name;
    document.querySelectorAll("[data-app-version]").forEach(node => {
      node.textContent = version;
    });
    if (name) {
      document.querySelectorAll("[data-app-name]").forEach(node => {
        node.textContent = name;
      });
    }
    const label = versionLabel();
    document.querySelectorAll(".gfs-clone-svg text").forEach(node => {
      if (/^İstanbul Havası v/.test(node.textContent || "")) node.textContent = label;
    });
  }
  fetch("/version.json", { cache: "no-store" })
    .then(response => response.ok ? response.json() : null)
    .then(applyCanonicalVersion)
    .catch(() => {});

  function utcLabel(utc) {
    const d = new Date(utc);
    const day = new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",year:"numeric"}).format(d);
    const clock = new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);
    return day+" "+clock+" UTC";
  }
  function shortRun(utc) {
    return new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(utc));
  }

  // ---- Helpers required by the SVG builder (were missing -> "isoMinute is not defined") ----
  let APP_NAME = "İstanbul Havası";
  function numeric(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function escapeXml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"
    }[ch]));
  }
  function isoMinute(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16) : null;
  }
  function localDate(value) { return new Date(new Date(value).getTime() + TR_OFFSET_MS); }
  function pad2(value) { return String(value).padStart(2, "0"); }
  function formatTrDate(date) {
    return pad2(date.getUTCDate()) + "." + pad2(date.getUTCMonth() + 1) + "." + date.getUTCFullYear() +
      " " + pad2(date.getUTCHours()) + ":" + pad2(date.getUTCMinutes());
  }
  function formatUtcDate(date) { return formatTrDate(date); }
  function runLabel(runId, latest) {
    const d = new Date(runId);
    const label = pad2(d.getUTCHours()) + "Z | " + pad2(d.getUTCDate()) + "." +
      pad2(d.getUTCMonth() + 1) + " " + pad2(d.getUTCHours()) + ":00";
    return latest ? "YENİ · " + label : label;
  }
  function runStamp(runId) {
    const d = new Date(runId);
    return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) + "T" + pad2(d.getUTCHours()) + "Z";
  }
  function boxesOverlap(a, b, pad = 4) {
    return a.x < b.x + b.width + pad && a.x + a.width + pad > b.x &&
      a.y < b.y + b.height + pad && a.y + a.height + pad > b.y;
  }
  function seriesCalloutPlacement({ x, y, plotX, plotY, plotWidth, plotHeight, label, avoidBoxes = [] }) {
    const labelWidth = Math.max(36, String(label || "").length * 6.8 + 12);
    const preferredBelow = y - plotY < 18;
    const preferredRight = x > plotX + plotWidth - 56;
    const place = (below, right) => {
      const labelX = right ? x - 10 : x + 10;
      const labelY = below ? y + 18 : y - 12;
      const boxX = right ? labelX - labelWidth : labelX - 5;
      const boxY = labelY - 12;
      return { below, nearRight: right, labelX, labelY, labelWidth, boxX, boxY,
        box: { x: boxX, y: boxY, width: labelWidth, height: 16 } };
    };
    const candidates = [[preferredBelow, preferredRight],[!preferredBelow, preferredRight],
      [preferredBelow, !preferredRight],[!preferredBelow, !preferredRight]];
    let fallback = null;
    for (const [below, right] of candidates) {
      const layout = place(below, right);
      const inside = layout.box.y >= plotY - 4 && layout.box.y + layout.box.height <= plotY + plotHeight + 20;
      if (!fallback) fallback = layout;
      if (inside && !avoidBoxes.some(box => boxesOverlap(layout.box, box))) return layout;
    }
    return fallback;
  }

  // ECMWF uses the same four-cycle valid-time renderer and axis rules as homepage GFS.
function isTemperatureField(field) {
  return field === "temperature_2m_c" || field === "temperature_850hpa_c";
}

function axisStep(field, maxValue) {
  if (field === "precipitation_6h_mm") {
    return Number.isFinite(maxValue) && maxValue > 16 ? 2 : 1;
  }
  if (field === "wind_speed_10m_kmh") return 10;
  return 5;
}

function peakUnit(field) {
  if (field === "precipitation_6h_mm") return "mm";
  if (field === "wind_speed_10m_kmh") return "km/sa";
  return "°C";
}

function formatAxisTick(value) {
  return String(Math.round(value));
}

function formatPeakValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("tr-TR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(n);
}

function buildPanelAxis(field, valuesBySeries, options = {}) {
  const includeOlderSeriesForScale = options.includeOlderSeriesForScale !== false;
  const latestValues = (valuesBySeries[valuesBySeries.length - 1] || []).filter(value => value !== null);
  // Do not let an older dashed cycle change the scale of the current output.
  // This is especially important for precipitation, where an obsolete spike
  // can otherwise create a huge 0–24 mm axis for a current 0–4 mm forecast.
  const latestPeak = latestValues.length ? Math.max(...latestValues) : null;
  const latestMin = latestValues.length ? Math.min(...latestValues) : null;
  const temperature = isTemperatureField(field);
  const latestTrough = temperature && latestPeak !== null && latestMin !== null && Math.abs(latestPeak - latestMin) > 1e-9
    ? latestMin
    : null;
  const allValues = valuesBySeries.flat().filter(value => value !== null);
  // Precipitation can opt out for Köy, where only the latest cycle defines
  // the rainfall scale. Temperature panels remain comparison-stable across
  // all cycles so an older cold/warm cycle is not clipped from the axis.
  const scaleValues =
    field === "precipitation_6h_mm"
      ? (includeOlderSeriesForScale ? allValues : latestValues)
      : allValues;
  const scaleMax = scaleValues.length ? Math.max(...scaleValues) : null;
  const step = axisStep(field, scaleMax);

  let low = 0;
  let high = step;
  if (latestValues.length) {
    if (temperature) {
      // Keep temperature charts readable around the latest cycle instead of
      // collapsing a nearly-flat forecast into a single 5-degree band.
      low = Math.floor(Math.min(...scaleValues) / step) * step;
      high = Math.ceil(Math.max(...scaleValues) / step) * step;
    } else {
      low = 0;
      high = Math.ceil(Math.max(0, ...scaleValues) / step) * step;
    }
  }
  // Reserve headroom when the newest peak is on/near the top tick.
  // This keeps the latest marker and value label fully inside the chart.
  if ((temperature || field === "precipitation_6h_mm") && latestValues.length && Number.isFinite(high) && Number.isFinite(latestPeak) &&
      high - latestPeak <= step * 0.25) {
    high += step;
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) {
    low = temperature && Number.isFinite(low) ? low : 0;
    high = low + step;
  }

  const ticks = [];
  for (let value = low; value <= high + 1e-9; value += step) {
    ticks.push(Math.round(value));
  }
  return { low, high, ticks, step, latestPeak, latestTrough };
}


function buildSeries(runs) {
  const docs = (Array.isArray(runs) ? runs : [])
    .filter(run => run && run.run_id_utc && Array.isArray(run.forecast_6_hourly))
    .slice()
    .sort((a, b) => Date.parse(a.run_id_utc) - Date.parse(b.run_id_utc))
    .slice(-4);
  if (docs.length < 1) throw new Error("At least one complete ECMWF run is required; found " + docs.length);

  const series = docs.map((document, index) => {
    const points = new Map();
    for (const point of document.forecast_6_hourly) {
      const key = isoMinute(point?.valid_time_utc);
      if (key) points.set(key, point);
    }
    if (!points.size) throw new Error("No valid forecast points for " + document.run_id_utc);
    return {
      document,
      points,
      label: runLabel(document.run_id_utc, index === docs.length - 1),
      color: CYCLE_COLORS.slice(-docs.length)[index],
    };
  });

  let common = [...series[series.length - 1].points.keys()];
  // The newest cycle defines the +180 h axis. Older cycles are drawn wherever they
  // have data; a short/partial older cycle must not shrink the whole chart.
  common.sort();
  if (common.length < 2) throw new Error("The available ECMWF cycles have fewer than two common valid times");

  const firstMs = Date.parse(common[0] + ":00Z");
  const latestRunMs = Date.parse(series[series.length - 1].document.run_id_utc);
  const validKeys = common.filter(key => {
    const timestamp = Date.parse(key + ":00Z");
    return timestamp >= firstMs && timestamp <= latestRunMs + 180 * 3600000;
  });
  if (validKeys.length < 2) throw new Error("The common valid-time window is too short");

  const pointsBySeries = series.map(item => validKeys.map(key => item.points.get(key)));
  const localLabels = validKeys.map(key => {
    const utc = new Date(key + ":00Z");
    const local = localDate(utc);
    return {
      localKey: local.getUTCFullYear() + "-" + pad2(local.getUTCMonth() + 1) + "-" +
        pad2(local.getUTCDate()) + "T" + pad2(local.getUTCHours()) + ":" + pad2(local.getUTCMinutes()),
      label: formatTrDate(local) + " TSİ",
      utcLabel: formatUtcDate(utc) + " UTC",
    };
  });
  const dates = validKeys.map(key => new Date(key + ":00Z"));
  const offsets = dates.map(date => (date.getTime() - firstMs) / 3600000);
  return { series, validKeys, pointsBySeries, localLabels, dates, offsets };
}

function buildSvg(runs) {
  const chart = buildSeries(runs);
  const { series, validKeys, pointsBySeries, localLabels, dates, offsets } = chart;
  const W = 1152;
  const H = 838;
  const panelWidth = 505;
  const panelHeight = 250;
  const panelLeft = [55, 592];
  const panelTop = [214, 493];
  const firstOffset = offsets[0];
  const spanHours = offsets[offsets.length - 1] - firstOffset;
  const xMin = -1;
  const xMax = spanHours + Math.max(1, spanHours * 0.015);
  const xRatio = value => (value - xMin) / (xMax - xMin);

  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-labelledby="istanbul-gfs-svg-title istanbul-gfs-svg-desc">',
    '<title id="istanbul-gfs-svg-title">İstanbul ECMWF · dört döngü valid-time karşılaştırması</title>',
    '<desc id="istanbul-gfs-svg-desc">Dört İstanbul ECMWF tahmin döngüsü aynı geçerlilik saatlerinde hizalanmıştır. Sıcaklık, 850 hPa sıcaklığı, yağış ve 10 metre rüzgârı karşılaştırılır.</desc>',
    '<g id="patch_1"><rect x="0" y="0" width="1152" height="838" style="fill: #0a1b29"/></g>',
    '<text x="63" y="34" fill="#7DD3D7" font-size="12" font-weight="700" letter-spacing="1.5" font-family="' + FONT + '">ECMWF IFS · İSTANBUL</text>',
    '<text x="1090" y="34" text-anchor="end" fill="#8EAEB7" font-size="8" font-weight="500" font-family="' + FONT + '">' + esc(versionLabel()) + '</text>',
    '<text x="63" y="76" fill="#FFFFFF" font-size="27" font-weight="750" font-family="' + FONT + '">Son ECMWF raporu · ' + series.length + ' döngü karşılaştırması</text>',
    '<text x="63" y="108" fill="#E7F2F6" font-size="14" font-family="' + FONT + '">Mevcut ECMWF çıktıları aynı geçerlilik saatlerinde (TSİ) üst üste karşılaştırılır.</text>',
    '<rect x="850" y="20" width="245" height="36" rx="11" fill="#0A1B29" stroke="#416174" stroke-width="1"/>',
    '<text x="972.5" y="43" text-anchor="middle" fill="#B8D7DF" font-size="12" font-family="' + FONT + '">' + series.length + ' ECMWF döngüsü karşılaştırılıyor</text>',
  ];

  series.slice().reverse().forEach((item, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = 335 + column * 290;
    const y = 148 + row * 26;
    const latest = item === series[series.length - 1];
    parts.push(
      '<line x1="' + x + '" y1="' + y + '" x2="' + (x + 38) + '" y2="' + y + '" stroke="' + item.color +
      '" stroke-width="' + (latest ? 3.2 : 1.8) + '"' + (latest ? "" : ' stroke-dasharray="4 3"') + ' stroke-linecap="round"/>',
      '<text x="' + (x + 49) + '" y="' + (y + 4) + '" fill="#FFFFFF" font-size="12" font-weight="' +
      (latest ? "700" : "500") + '" font-family="' + FONT + '">' + escapeXml(item.label) + '</text>'
    );
  });
  const metadata = [];
  PANELS.forEach((spec, panelIndex) => {
    const column = panelIndex % 2;
    const row = Math.floor(panelIndex / 2);
    const px = panelLeft[column];
    const py = panelTop[row];
    const plotX = px + 50;
    const plotY = py + 57;
    const plotWidth = panelWidth - 73;
    const plotHeight = 146;
    const valuesBySeries = pointsBySeries.map(points => points.map(point => numeric(point?.[spec.field])));
    const allValues = valuesBySeries.flat().filter(value => value !== null);
    const axis = buildPanelAxis(spec.field, valuesBySeries);
    const { low, high, ticks, latestPeak, latestTrough } = axis;

    const xPositions = offsets.map(offset => plotX + xRatio(offset) * plotWidth);
    const yFor = value => plotY + (high - value) * plotHeight / (high - low);
    const patchId = ["patch_6", "patch_11", "patch_16", "patch_21"][panelIndex];
    parts.push(
      '<g id="' + patchId + '"><rect x="' + px + '" y="' + py + '" width="' + panelWidth + '" height="' +
      panelHeight + '" rx="13" style="fill: #102a3a" stroke="#416174" stroke-width="1"/></g>',
      '<g id="istanbul-panel-' + spec.id + '">',
      '<text x="' + (px + 18) + '" y="' + (py + 31) + '" fill="#FFFFFF" font-size="18" font-weight="700" font-family="' +
      FONT + '">' + escapeXml(spec.title) + '</text>',
      '<text x="' + (px + panelWidth - 17) + '" y="' + (py + 30) + '" text-anchor="end" fill="#E7F2F6" font-size="12" font-weight="650" font-family="' +
      FONT + '">' + escapeXml(spec.unit) + '</text>'
    );

    ticks.slice().reverse().forEach(value => {
      const y = yFor(value);
      parts.push(
        '<line x1="' + plotX + '" y1="' + y + '" x2="' + (plotX + plotWidth) + '" y2="' + y +
        '" stroke="#456579" stroke-width="1" stroke-dasharray="2 4" opacity=".65"/>',
        '<text x="' + (plotX - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="#E7F2F6" font-size="11" font-weight="600" font-family="' +
        FONT + '" data-axis-tick="true">' + formatAxisTick(value) + '</text>'
      );
    });

    // Day ticks sit at true local (TSİ) midnights on the time-proportional axis, so they stay
    // correct when ECMWF switches from 3-hourly to 6-hourly steps after F144.
    const firstValidMs = dates[0].getTime();
    const lastValidMs = dates[dates.length - 1].getTime();
    const firstLocal = localDate(dates[0]);
    let midnightMs = Date.UTC(firstLocal.getUTCFullYear(), firstLocal.getUTCMonth(), firstLocal.getUTCDate() + 1) - TR_OFFSET_MS;
    for (; midnightMs <= lastValidMs + 1; midnightMs += 24 * 3600000) {
      const x = plotX + xRatio((midnightMs - firstValidMs) / 3600000) * plotWidth;
      if (x < plotX - 0.5 || x > plotX + plotWidth + 0.5) continue;
      const d = localDate(new Date(midnightMs));
      const day = pad2(d.getUTCDate());
      const weekday = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"][d.getUTCDay()];
      parts.push(
        '<line x1="' + x.toFixed(2) + '" x2="' + x.toFixed(2) + '" y1="' + plotY + '" y2="' + (plotY + plotHeight) +
        '" stroke="#456579" stroke-width="1" stroke-dasharray="1 5" opacity=".55"/>',
        '<text x="' + x.toFixed(2) + '" y="' + (plotY + plotHeight + 19) + '" text-anchor="middle" fill="#E7F2F6" font-size="10" font-weight="650" font-family="' +
        FONT + '"><tspan x="' + x.toFixed(2) + '">' + day + '</tspan><tspan x="' + x.toFixed(2) + '" dy="13">' + weekday + '</tspan></text>'
      );
    }

    const panelSeries = [];
    series.forEach((item, seriesIndex) => {
      const values = valuesBySeries[seriesIndex];
      // Older cycles may contain peaks outside the current/latest axis.
      // Do not connect those out-of-range points back into the plot: a huge
      // obsolete spike can otherwise create a diagonal/vertical line through
      // the current chart. Raw values remain in metadata for tooltips.
      const plotValues = values.map(value =>
        value === null || value < low || value > high ? null : value
      );
      const yPositions = plotValues.map(value => value === null ? null : Number(yFor(value).toFixed(3)));
      const leadHours = pointsBySeries[seriesIndex].map(point => {
        const n = Number(point?.forecast_hour);
        return Number.isFinite(n) ? Math.round(n) : null;
      });
      const directions = pointsBySeries[seriesIndex].map(point =>
        spec.field === "wind_speed_10m_kmh" ? numeric(point?.wind_direction_10m_deg) : null
      );
      let pathData = "";
      let open = false;
      plotValues.forEach((value, index) => {
        if (value === null) return; // bridge steps an older cycle does not have (3 h vs 6 h grid)
        pathData += (open ? " L " : " M ") + xPositions[index].toFixed(3) + " " + yPositions[index];
        open = true;
      });
      const latest = seriesIndex === series.length - 1;
      parts.push(
        '<path id="gfs-series-' + spec.id + '-' + seriesIndex + '" data-gfs-series-run-id="' +
        escapeXml(item.document.run_id_utc) + '" d="' + pathData + '" fill="none" stroke="' + item.color + '" stroke-width="' +
        (latest ? 3.2 : 1.8) + '"' + (latest ? "" : ' stroke-dasharray="4 3"') +
        ' stroke-linecap="round" stroke-linejoin="round" opacity="' + (latest ? "1" : ".94") + '"/>'
      );
      if (latest) values.forEach((value, index) => {
        if (value !== null) parts.push('<circle cx="' + xPositions[index].toFixed(3) + '" cy="' +
          yPositions[index] + '" r="2.8" fill="' + item.color + '"/>');
      });
      const pushExtremeMarker = (kind, extreme, avoidBoxes) => {
        if (extreme === null) return null;
        let extremeIndex = -1;
        values.forEach((value, index) => {
          if (value !== null && Math.abs(value - extreme) < 1e-9 && extremeIndex < 0) extremeIndex = index;
        });
        if (extremeIndex < 0) return null;
        const pointX = xPositions[extremeIndex];
        const pointY = yPositions[extremeIndex];
        const label = formatPeakValue(extreme) + " " + peakUnit(spec.field);
        const timeLabel = localLabels[extremeIndex]?.label || "";
        const place = seriesCalloutPlacement({
          x: pointX, y: pointY, plotX, plotY, plotWidth, plotHeight, label, avoidBoxes
        });
        const valueAttr = kind === "trough" ? "data-latest-trough-value" : "data-latest-peak-value";
        const timeAttr = kind === "trough" ? "data-latest-trough-time" : "data-latest-peak-time";
        const className = kind === "trough" ? "gfs-latest-trough-marker" : "gfs-latest-peak-marker";
        parts.push(
          '<g class="' + className + '" ' + valueAttr + '="' + escapeXml(label) +
          '" ' + timeAttr + '="' + escapeXml(timeLabel) + '">',
          '<circle cx="' + Number(pointX).toFixed(3) + '" cy="' + pointY +
          '" r="5.2" fill="' + item.color + '" stroke="#F7FDFF" stroke-width="1.4"/>',
          '<rect x="' + Number(place.boxX).toFixed(3) + '" y="' + Number(place.boxY).toFixed(3) +
          '" width="' + place.labelWidth.toFixed(1) + '" height="16" rx="3" fill="#0A1B29" fill-opacity=".88"/>',
          '<text x="' + Number(place.labelX).toFixed(3) + '" y="' + Number(place.labelY).toFixed(3) +
          '" text-anchor="' + (place.nearRight ? "end" : "start") +
          '" fill="#F7FDFF" font-size="11" font-weight="800" font-family="' + FONT + '">' +
          escapeXml(label) + '</text>',
          '</g>'
        );
        return { box: place.box, x: pointX, y: pointY };
      };
      if (latest) {
        const peak = pushExtremeMarker("peak", latestPeak, []);
        const avoid = [];
        if (peak) {
          avoid.push(peak.box);
          avoid.push({ x: peak.x - 8, y: peak.y - 8, width: 16, height: 16 });
        }
        pushExtremeMarker("trough", latestTrough, avoid);
      }

      panelSeries.push({
        label: item.label,
        run_id_utc: item.document.run_id_utc,
        color: item.color,
        lead_hours: leadHours,
        values,
        y_positions: yPositions,
        directions_deg: directions,
      });
    });

    metadata.push({
      id: spec.id,
      title: spec.title,
      unit: spec.unit,
      plot: { x: plotX, y: plotY, width: plotWidth, height: plotHeight },
      x_positions: xPositions.map(value => Number(value.toFixed(3))),
      valid_times: localLabels.map(item => ({
        local_key: item.localKey,
        label: item.label,
        utc_label: item.utcLabel,
      })),
      series: panelSeries,
    });

    if (!allValues.length) {
      parts.push('<text x="' + (plotX + plotWidth / 2) + '" y="' + (plotY + plotHeight / 2) +
        '" text-anchor="middle" fill="#E7F2F6" font-size="13" font-family="' + FONT + '">Bu değişken için veri yok</text>');
    }
    parts.push("</g>");
  });

  const metadataText = JSON.stringify({ version: 1, renderer: "cloudflare-js-v3", panels: metadata })
    .replace(/\]\]>/g, "]]\\u003e");
  parts.push(
    '<text x="63" y="810" fill="#E7F2F6" font-size="11" font-family="' + FONT + '">Aynı geçerlilik saatleri (TSİ) · ' +
    validKeys.length + ' ortak nokta · ' + series.length + ' döngü</text>',
    '<text x="1090" y="810" text-anchor="end" fill="#E7F2F6" font-size="10" font-family="' + FONT +
    '">Kaynak: MeteoPT ECMWF · İstanbul nokta tahmini</text>',
    '<metadata id="gfs-renderer-version">cloudflare-js-v2</metadata>',
    '<metadata id="gfs-interactive-data"><![CDATA[' + metadataText + ']]></metadata>',
    '<g id="gfs-interaction-layer">'
  );
  metadata.forEach(panel => {
    const plot = panel.plot;
    const xStart = panel.x_positions[0];
    parts.push(
      '<g class="gfs-panel-interaction" data-panel-id="' + panel.id + '">',
      '<rect class="gfs-hit-area" data-panel-id="' + panel.id + '" x="' + plot.x + '" y="' + plot.y +
      '" width="' + plot.width + '" height="' + plot.height + '" fill="transparent" pointer-events="all" tabindex="0" role="group" aria-label="' +
      escapeXml(panel.title) + ' grafiği; ok tuşlarıyla geçerlilik saatleri arasında gezinin"/>',
      '<line class="gfs-tooltip-crosshair" x1="' + xStart + '" x2="' + xStart + '" y1="' + plot.y +
      '" y2="' + (plot.y + plot.height) + '" stroke="#EAF5F8" stroke-width="1.1" stroke-dasharray="4 4" opacity=".78" visibility="hidden" pointer-events="none"/>',
      '<g class="gfs-tooltip-markers" pointer-events="none"></g>',
      "</g>"
    );
  });
  parts.push("</g></svg>");
  const body = parts.join("");
  if (body.length > 1800000) throw new Error("Generated Istanbul ECMWF SVG exceeds the D1 publication row safety limit");
  const latest = series[series.length - 1].document;
  return {
    key: "notifications/istanbul-ecmwf-" + runStamp(latest.run_id_utc) + "-comparison.svg",
    run_id_utc: latest.run_id_utc,
    body,
    common_valid_time_count: validKeys.length,
  };
}


  function renderSvg(runs) {
    const host=$("ecmwf-gfs-comparison-container");
    if(!host)return;
    const chart=host.querySelector(".gfs-interactive-chart");
    if(!chart)return;
    chart.innerHTML="";
    ["display","grid-template-columns","grid-auto-flow","gap"].forEach(prop=>chart.style.removeProperty(prop));
    const svgText=buildSvg(runs).body;
    const doc=new DOMParser().parseFromString(svgText,"image/svg+xml");
    const svg=doc.documentElement;
    chart.appendChild(document.importNode(svg,true));
    const liveSvg=chart.querySelector("svg");
    const metadataNode=liveSvg&&liveSvg.querySelector("#gfs-interactive-data");
    if(!liveSvg||!metadataNode)return;
    let metadata;
    try{metadata=JSON.parse(metadataNode.textContent||"{}");}catch(_){return;}
    if(typeof attachGfsSvgInteractions!=="function")return;
    // Phones: same vertical four-panel stack as the homepage GFS report.
    if(typeof isMobileGfsLayout==="function"&&isMobileGfsLayout()&&typeof buildMobileGfsPanelViews==="function"){
      const views=buildMobileGfsPanelViews(liveSvg,metadata);
      if(views&&views.length){
        liveSvg.remove();
        chart.dataset.mobilePanels="true";
        chart.classList.add("gfs-mobile-panel-stack");
        chart.style.setProperty("display","grid","important");
        chart.style.setProperty("grid-template-columns","minmax(0,1fr)","important");
        chart.style.setProperty("grid-auto-flow","row","important");
        chart.style.setProperty("gap","12px","important");
        chart.__gfsMobileSyncGroup=null;
        const syncGroup=chart.__gfsMobileSyncGroup={members:[]};
        views.forEach(({svg:panelSvg,metadata:panelMetadata})=>{
          const panelHost=document.createElement("div");
          panelHost.className="gfs-mobile-panel-host";
          forceDarkGfsSvg(panelSvg);
          removeNativeMobileGfsLegend(panelSvg);
          panelHost.style.setProperty("background","#0A1B29","important");
          panelHost.style.setProperty("overflow","hidden","important");
          panelHost.style.setProperty("position","relative","important");
          addMobileGfsCycleLabels(panelHost,panelMetadata.panels&&panelMetadata.panels[0],panelSvg);
          panelSvg.style.setProperty("overflow","hidden","important");
          panelHost.appendChild(panelSvg);
          chart.appendChild(panelHost);
          attachGfsSvgInteractions(panelHost,panelSvg,panelMetadata,syncGroup);
        });
        return;
      }
    }
    chart.classList.remove("gfs-mobile-panel-stack");
    delete chart.dataset.mobilePanels;
    attachGfsSvgInteractions(chart,liveSvg,metadata,null,true);
  }

  function tableFinite(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  }
  function tableNumber(value) {
    return tableFinite(value) ? Number(value) : null;
  }
  function snowlnTextColor(value) {
    // Snowline near sea level is the strongest snow-favourable signal.
    // 0–100 m is the Deep Purple core; higher snowlines move away through
    // violet, blue, cyan, green, yellow, orange and red.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [0,    [168, 85, 247]],
      [100,  [168, 85, 247]],
      [200,  [192, 132, 252]],
      [300,  [167, 139, 250]],
      [500,  [129, 140, 248]],
      [750,  [59, 130, 246]],
      [1000, [14, 165, 233]],
      [1500, [6, 182, 212]],
      [2000, [20, 184, 166]],
      [2500, [34, 197, 94]],
      [3000, [132, 204, 22]],
      [3500, [234, 179, 8]],
      [4000, [249, 115, 22]],
      [5000, [220, 38, 38]]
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
    return "rgb(220,38,38)";
  }

  function isSnowSetup(t850, wetbulbValue, snowline) {
    // Combined scenario: T.850 near -10 °C, wet-bulb near 0 °C,
    // and snowline close to sea level. Highlight only when all three
    // model fields agree in the same forecast row.
    return t850 !== null && wetbulbValue !== null && snowline !== null &&
      t850 >= -11 && t850 <= -9 &&
      wetbulbValue >= -0.5 && wetbulbValue <= 0.5 &&
      snowline >= 0 && snowline <= 100;
  }


  function wetBulbTextColor(value) {
    // wet-bulb: zero is vivid deep purple; +2 °C reaches clear blue.
    // Higher positive values progress through increasingly deep blues.
    // Sub-zero values retain the red scale.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (v === 0) return "rgb(168,85,247)";

    const stops = v < 0 ? [
      [-30, [153, 27, 27]],
      [-20, [185, 28, 28]],
      [-10, [220, 38, 38]],
      [-5,  [239, 68, 68]],
      [-1,  [248, 113, 113]],
      [-0.5,[168, 85, 247]],
      [-0.1,[168, 85, 247]]
    ] : [
      [0,   [168, 85, 247]],  // deep purple snow-favourable centre
      [0.5, [168, 85, 247]],  // retain the core through +0.5 °C
      [1,   [99, 102, 241]],  // indigo
      [1,   [99, 102, 241]],  // indigo
      [1.5, [79, 100, 246]],  // blue-violet
      [2,   [59, 130, 246]],  // clear blue from +2 °C
      [5,   [37, 99, 235]],   // royal blue
      [10,  [29, 78, 216]],   // strong blue
      [20,  [30, 64, 175]],   // deep blue
      [30,  [30, 58, 138]]    // darkest blue
    ];

    if (v < 0 && v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
    if (v > 0 && v >= stops[stops.length - 1][0]) return "rgb(" + stops[stops.length - 1][1].join(",") + ")";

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
    return v < 0 ? "rgb(252,165,165)" : "rgb(30,58,138)";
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
      [-11, [168, 85, 247]],
      [-9,  [168, 85, 247]],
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

  function windTextColor(value) {
    // Wind speed scale in km/h: calm grey, then green, yellow, pink,
    // and Deep Purple from 40 km/h upward.
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    const stops = [
      [0,  [156, 163, 175]], // grey
      [10, [34, 197, 94]],   // green
      [20, [250, 204, 21]],  // yellow
      [30, [236, 72, 153]],  // pink
      [40, [168, 85, 247]]   // Deep Purple
    ];
    if (v <= 0) return "rgb(" + stops[0][1].join(",") + ")";
    if (v >= 40) return "rgb(" + stops[4][1].join(",") + ")";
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
    return "rgb(168,85,247)";
  }

  function metricTextColor(field, value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return "";
    if (field === "wetbulb") return wetBulbTextColor(v);
    if (field === "t850") return t850TextColor(v);
    if (field === "wind") return windTextColor(v);
    let min, max, hueStart, hueEnd;

    // Each remaining column has its own physically intuitive colour progression.
    if (field === "t2m") {
      min = -10; max = 35; hueStart = 220; hueEnd = 5;       // cold blue → warm red
    } else if (field === "precip") {
      if (v <= 0) return "hsl(205 18% 68%)";
      min = 0.1; max = 40; hueStart = 205; hueEnd = 285;     // blue → cyan → green → yellow → orange → purple
    } else if (field === "rh2m") {
      min = 0; max = 100; hueStart = 28; hueEnd = 210;       // dry orange → green → humid blue
    } else {
      return "";
    }

    const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
    const hue = hueStart + (hueEnd - hueStart) * t;
    return "hsl(" + hue.toFixed(1) + " 78% 72%)";
  }


  function tableDisplay(value, digits=1) {
    return value === null ? "—" : Number(value).toLocaleString("en-GB",{minimumFractionDigits:digits,maximumFractionDigits:digits});
  }
  function tableWetBulb(temp, humidity) {
    if (!Number.isFinite(temp) || !Number.isFinite(humidity) ||
        temp < -20 || temp > 50 || humidity < 5 || humidity > 100) return null;
    if (humidity === 100) return temp;
    const rh = Math.min(humidity, 99);
    const value = temp * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(temp + rh)
      - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
      - 4.686035;
    return Number.isFinite(value) ? Math.min(temp, value) : null;
  }
  function tableValueCell(value, field, digits=1, snowSetup=false, noPrecipitation=false) {
    if (value === null) return '<span class="meteopt-value">—</span>';
    const snowSetupField = field === "t850" || field === "wetbulb" || field === "snowln";
    const noPrecipField = field === "wetbulb" || field === "snowln";
    const textColor = noPrecipitation && noPrecipField
      ? "rgb(156,163,175)"
      : (snowSetup && snowSetupField
        ? "rgb(168,85,247)"
        : (field === "snowln" ? snowlnTextColor(value) : metricTextColor(field, value)));
    return '<span class="meteopt-value" style="color:'+textColor+'">'+tableDisplay(value,digits)+'</span>';
  }
  function tableWindCell(speed, direction, digits=0) {
    if (speed === null) return '<span class="meteopt-value">—</span>';
    const textColor = metricTextColor("wind", speed);
    const arrow=direction===null?"":'<span class="meteopt-wind-arrow" style="--wind-angle:'+((Number(direction)+180)%360)+'deg" aria-label="Rüzgâr yönü '+Math.round(direction)+'°">↑</span>';
    return '<span class="meteopt-value meteopt-wind-value" style="color:'+textColor+'">'+tableDisplay(speed,digits)+arrow+'</span>';
  }
  function ecmwfTableDateLabel(point, runId, step) {
    const rawDate=point&&point.valid_time_utc?new Date(point.valid_time_utc):new Date(new Date(runId).getTime()+step*3600000);
    if(!Number.isFinite(rawDate.getTime()))return "—";
    // Homepage GFS table convention is intentionally retained: valid timestamp
    // is shifted back 3h before the TSİ display.
    const date=new Date(rawDate.getTime()-3*3600000);
    const datePart=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Istanbul",weekday:"short",day:"numeric",month:"short"}).format(date);
    const hour=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Istanbul",hour:"2-digit",hourCycle:"h23"}).format(date);
    return datePart+" "+hour+" TSİ";
  }
  function renderTable(doc) {
    const body=$("meteopt-table-body");
    if(!body)return;
    const points=Array.isArray(doc.forecasts)&&doc.forecasts.length?doc.forecasts:(Array.isArray(doc.forecast_6_hourly)?doc.forecast_6_hourly:[]);
    const hours=points.map(point=>({step:Number(point.forecast_hour),point}))
      .filter(item=>Number.isFinite(item.step)&&item.step>0&&item.step<=180&&item.step%3===0)
      .sort((a,b)=>a.step-b.step);
    if(!hours.length){
      body.innerHTML='<tr><td colspan="10" class="meteopt-table-empty">ECMWF F180 tahmin adımları henüz yok.</td></tr>';
      $("ecmwf-table-status").textContent="Tahmin adımı bulunamadı";
      return;
    }
    const rows=hours.map(item=>{
      const p=item.point||{};
      const t850=p.temperature_850hpa&&p.temperature_850hpa.mean_c;
      const w850=p.wind_850hpa&&p.wind_850hpa.mean_kmh;
      const d10=tableNumber(p.wind_direction_10m_deg);
      const d850=tableNumber(p.wind_direction_850hpa_deg ?? (p.wind_850hpa&&p.wind_850hpa.direction_deg));
      const temp=tableNumber(p.temperature_2m_c);
      const rh=tableNumber(p.humidity_2m_percent);
      const snow=tableNumber(p.snowln ?? p.snow_level_m);
      const precip=tableNumber(p.precipitation_interval_mm ?? p.precipitation_6h_mm);
      const wetBulbValue=tableWetBulb(temp,rh);
      const snowSetup=isSnowSetup(tableNumber(t850),wetBulbValue,snow);
      const noPrecipitation=precip!==null&&Number(precip.toFixed(1))===0;
      const vals=[
        tableValueCell(temp,"t2m"),
        tableValueCell(precip,"precip"),
        tableWindCell(tableNumber(p.wind_speed_10m_kmh),d10,0),
        tableValueCell(tableNumber(t850),"t850",1,snowSetup),
        tableWindCell(tableNumber(w850),d850,0),
        tableValueCell(rh,"rh2m",0),
        tableValueCell(wetBulbValue,"wetbulb",1,snowSetup,noPrecipitation),
        tableValueCell(snow,"snowln",0,snowSetup,noPrecipitation)
      ];
      return '<tr><td>'+item.step+'</td><td>'+esc(ecmwfTableDateLabel(p,doc.run_id_utc,item.step))+'</td>'+vals.map(v=>'<td>'+v+'</td>').join("")+'</tr>';
    });
    body.innerHTML=rows.join("");
    const run=doc.run_id_utc?new Date(doc.run_id_utc):null;
    $("ecmwf-table-run").textContent=run&&Number.isFinite(run.getTime())
      ?"Run: "+new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",hourCycle:"h23"}).format(run)+"Z"
      :"ECMWF döngüsü";
    $("ecmwf-table-updated").textContent=doc.updated_at_utc
      ?"Yayın: "+new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(doc.updated_at_utc))+" TSİ"
      :"Yayın zamanı bilinmiyor";
    const intervals=Array.from(new Set(hours.slice(1).map((item,index)=>item.step-hours[index].step).filter(v=>Number.isFinite(v)&&v>0))).sort((a,b)=>a-b);
    const cadence=intervals.length?intervals.map(v=>v+" saat").join("/"):"model";
    $("ecmwf-table-status").textContent=rows.length+" adım · "+cadence+" aralıklı · 180. saate kadar";
  }

  // The API's comparison_runs holds only the OLDER cycles; the current one is the document itself.
  function comparisonRuns(doc){
    const byRun=new Map();
    for(const r of [...(Array.isArray(doc.comparison_runs)?doc.comparison_runs:[]),doc]){
      if(r&&r.run_id_utc&&Array.isArray(r.forecast_6_hourly)&&r.forecast_6_hourly.length)byRun.set(Date.parse(r.run_id_utc),{run_id_utc:r.run_id_utc,forecast_6_hourly:r.forecast_6_hourly});
    }
    return [...byRun.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]).slice(-4);
  }

  // The homepage comparison frame only needs the chart builder, not this page's loader.
  if(window.ECMWF_CHART_LIBRARY_ONLY){
    window.buildEcmwfComparisonSvg=doc=>buildSvg(comparisonRuns(doc)).body;
    return;
  }

  async function load() {
    const status=$("ecmwf-table-status");
    try{
      const response=await fetch("/api/ecmwf/latest?t="+Date.now(),{cache:"no-store"});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const doc=await response.json();
      if(!doc||doc.schema!=="gfs-watch.ecmwf-eps.v1"||doc.status!=="ready")throw new Error("ECMWF veri paketi hazır değil.");
      try{renderSvg(comparisonRuns(doc));}catch(chartError){console.error("ECMWF grafik hatası",chartError);}
      renderTable(doc);
      const setText=(id,text)=>{const el=$(id);if(el)el.textContent=text;};
      setText("ecmwf-run-meta","Döngü: "+shortRun(doc.run_id_utc)+" UTC · Grafik: +180 saat");
      // Expected newest cycle: 00Z/12Z becomes available at MeteoPT ~7 h after its nominal time.
      const nowMs=Date.now(), slot=12*3600000, avail=7*3600000;
      const expectedMs=Math.floor((nowMs-avail)/slot)*slot;
      const gotMs=Date.parse(doc.run_id_utc);
      const waiting=Number.isFinite(gotMs)&&gotMs<expectedMs;
      setText("ecmwf-updated",waiting
        ? "Yeni döngü ("+String(new Date(expectedMs).getUTCHours()).padStart(2,"0")+"Z) MeteoPT'de bekleniyor · 5 dk'da bir kontrol"
        : "Güncel döngü · 5 dk'da bir kontrol");
      setText("ecmwf-table-run","Döngü: "+shortRun(doc.run_id_utc)+" UTC");
      setText("ecmwf-table-updated",waiting?"Yeni döngü bekleniyor":"Güncel");
      status.textContent="Güncel · MeteoPT ECMWF";
    }catch(error){
      status.textContent="ECMWF verisi alınamadı · "+(error.message||"geçici bağlantı sorunu");
    }
  }

  load();
  window.setInterval(load,300000);
})();