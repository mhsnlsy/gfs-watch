// Expandable weather alerts for Istanbul Havası live observation card.
(function () {
  "use strict";

  const GFS_URLS = [
    "/gfs/latest",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest"
  ];
  const AIFS_URLS = [
    "/ai/verification?runs=4",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ai/verification?runs=4"
  ];
  const SST_URL = "/data/istanbul-north-sst.json";
  const SEVEN_DAYS_MS = 168 * 3600000;
  const SST_MAX_AGE_MS = 48 * 3600000;
  const MAX_SNOW_SURFACE_TEMP_C = 4.0;
  const $ = id => document.getElementById(id);
  const finite = value => value !== null && value !== undefined && value !== "" &&
    Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const fmt = value => Number(value).toLocaleString("tr-TR", {
    minimumFractionDigits: 1, maximumFractionDigits: 1
  });

  function localDateKey(ms) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(ms));
    const part = type => parts.find(item => item.type === type)?.value || "";
    return part("year") + "-" + part("month") + "-" + part("day");
  }

  function localDayLabel(key) {
    const date = new Date(key + "T12:00:00+03:00");
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", weekday: "short", day: "numeric", month: "short"
    }).format(date);
  }

  function localTimeLabel(ms) {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(new Date(ms));
  }

  function wetBulb(tempC, humidityPercent) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
        tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
    if (humidityPercent === 100) return tempC;
    const rh = Math.min(humidityPercent, 99);
    const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
      + Math.atan(tempC + rh) - Math.atan(rh - 1.676331)
      + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    return Number.isFinite(value) ? Math.min(tempC, value) : null;
  }

  function isNortherly(degrees) {
    const bearing = num(degrees);
    if (bearing === null) return false;
    const value = ((bearing % 360) + 360) % 360;
    // WNW → N → ENE, matching the live sea-effect rain indicator.
    return value >= 292.5 || value <= 67.5;
  }

  function usableSeaTemperature(data, now) {
    if (!data || data.schema !== "istanbul-north-sst.v1" || !finite(data.average_c)) return null;
    const updated = Date.parse(data.updated_at_utc || "");
    const valid = Date.parse(data.valid_at_utc || "");
    if (!Number.isFinite(updated) || !Number.isFinite(valid)) return null;
    if (now - updated < -3600000 || now - updated > SST_MAX_AGE_MS) return null;
    if (now - valid < -3600000 || now - valid > SST_MAX_AGE_MS) return null;
    return Number(data.average_c);
  }

  function scoreSnowPotential(point, seaTemperature) {
    const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const temp850 = num(point.temperature_850hpa_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 === null || humidity === null ? null : wetBulb(temp2, humidity);
    const snowline = num(point.snowln ?? point.snowln_m ?? point.snow_level_m);
    const wind = num(point.wind_speed_10m_kmh);
    const direction = num(point.wind_direction_10m_deg);

    // A precipitation signal and a near-surface temperature at or below 4.0 °C
    // are mandatory for snow/sleet potential, including sea-effect scenarios.
    // Above this limit the event is treated as rain, regardless of wind or SST.
    if (rain === null || rain < 0.2) return null;
    if (temp2 === null || temp2 > MAX_SNOW_SURFACE_TEMP_C) return null;

    let score = 0;

    if (temp850 !== null) {
      if (temp850 <= -10) score += 3.2;
      else if (temp850 <= -8) score += 2.8;
      else if (temp850 <= -6) score += 2.2;
      else if (temp850 <= -4) score += 1.5;
      else if (temp850 <= -2) score += 0.8;
      else if (temp850 <= 0) score += 0.2;
    }

    if (wet !== null) {
      if (wet <= 0) score += 3.0;
      else if (wet <= 0.5) score += 2.5;
      else if (wet <= 1.0) score += 2.0;
      else if (wet <= 2.0) score += 1.0;
      else if (wet <= 2.8) score += 0.5;
    }

    if (temp2 !== null) {
      if (temp2 <= 0) score += 2.0;
      else if (temp2 <= 1.5) score += 1.7;
      else if (temp2 <= 3) score += 1.2;
      else if (temp2 <= 4.5) score += 0.7;
      else if (temp2 <= 6) score += 0.2;
    }

    if (snowline !== null) {
      if (snowline <= 100) score += 2.0;
      else if (snowline <= 300) score += 1.6;
      else if (snowline <= 600) score += 1.1;
      else if (snowline <= 1000) score += 0.6;
      else if (snowline <= 1500) score += 0.2;
    }

    if (rain >= 2) score += 1.1;
    else if (rain >= 0.8) score += 0.8;
    else score += 0.4;

    const northerly = isNortherly(direction);
    const northerlyWind = northerly && wind !== null && wind > 10.5;
    const seaVsSurface = seaTemperature !== null && temp2 !== null
      ? seaTemperature - temp2 : null;
    const seaVs850 = seaTemperature !== null && temp850 !== null
      ? seaTemperature - temp850 : null;
    // Sea-effect snow support is a compound signal: fresh Black Sea SST,
    // WNW–N–ENE wind above the site's 10.5 km/h threshold, warmer sea than
    // land, and a cold enough 850 hPa air mass. Wind alone never creates
    // a snow alert.
    const marineSupport = northerlyWind &&
      seaVsSurface !== null && seaVsSurface >= 0.5 &&
      seaVs850 !== null && seaVs850 >= 5 &&
      temp850 !== null && temp850 <= -2;

    if (marineSupport) {
      score += 1.2;
      if (seaVs850 >= 8) score += 0.8;
    }

    // Do not suppress marginal mixed-precipitation setups merely because
    // one diagnostic is outside the narrow ideal-snow range.
    const hasColdPotential =
      (temp850 !== null && temp850 <= -2) ||
      (wet !== null && wet <= 2.8 && temp2 !== null && temp2 <= 5.5) ||
      (snowline !== null && snowline <= 1200 && temp2 !== null && temp2 <= 4.5) ||
      marineSupport;
    if (!hasColdPotential) return null;

    const strongSnowProfile = score >= 8 &&
      (wet === null || wet <= 0.3) &&
      (temp2 === null || temp2 <= 1.5) &&
      (temp850 === null || temp850 <= -7) &&
      (snowline === null || snowline <= 350);

    const boundaryLimited =
      (temp2 !== null && temp2 > 2.5) ||
      (wet !== null && wet > 1.2) ||
      (temp850 !== null && temp850 > -5) ||
      (snowline !== null && snowline > 500);

    let type;
    if (strongSnowProfile) {
      type = "Kar ihtimali";
    } else if (marineSupport) {
      type = "Deniz etkili karla karışık yağmur ihtimali";
    } else {
      type = "Karla karışık yağmur ihtimali";
    }

    let level = score >= 8 && !boundaryLimited ? "Orta" : "Düşük";
    if (score < 5) level = "Düşük";

    const reasons = [];
    if (marineSupport) {
      reasons.push(
        "Kuzeyli rüzgâr " + fmt(wind) + " km/sa; deniz suyu " +
        fmt(seaTemperature) + "°C, 850 hPa hava " + fmt(temp850) +
        "°C. Deniz etkisi yağış bantlarını destekleyebilir."
      );
    } else if (northerlyWind && seaTemperature !== null && temp850 !== null && temp850 > -2) {
      reasons.push("Kuzeyli rüzgâr deniz etkisini destekliyor; ancak üst seviyedeki soğuk hava henüz sınırlı.");
    }

    if (temp2 !== null && temp2 > 2.5) {
      reasons.push("2 m sıcaklığı " + fmt(temp2) + "°C; kar için üst sınıra yakın.");
    }
    if (wet !== null && wet > 0.5) {
      reasons.push("Wet-bulb " + fmt(wet) + "°C; pozitif değer karın yere kadar ulaşmasını zorlaştırıyor.");
    }
    if (temp850 !== null && temp850 > -7) {
      reasons.push("T.850 " + fmt(temp850) + "°C; üst seviyedeki soğuk hava kuvvetli kar için yeterince güçlü değil.");
    }
    if (snowline !== null && snowline > 300) {
      reasons.push("Snowln " + Math.round(snowline) + " m; kar seviyesi deniz seviyesine kadar inmiyor.");
    }
    if (!reasons.length) {
      reasons.push("Yağış ve sıcaklık profili kar oluşumunu destekliyor; saat yaklaştıkça güncellenecek.");
    }

    return {
      score,
      type,
      level,
      temp2,
      temp850,
      wet,
      snowline,
      rain,
      wind,
      direction,
      marineSupport,
      reasons
    };
  }

  function latestAifsRun(doc) {
    const runs = Array.isArray(doc?.models?.aifs?.runs) ? doc.models.aifs.runs : [];
    return runs
      .filter(run => run?.run_id_utc && Array.isArray(run.forecast_3_hourly) && run.forecast_3_hourly.length)
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))[0] || null;
  }

  function aifsPointAtTime(run, targetMs) {
    if (!run || !Array.isArray(run.forecast_3_hourly) || !Number.isFinite(targetMs)) return null;
    let best = null;
    let bestDiff = Infinity;
    for (const point of run.forecast_3_hourly) {
      const stamp = Date.parse(point?.valid_time_utc || "");
      if (!Number.isFinite(stamp)) continue;
      const diff = Math.abs(stamp - targetMs);
      if (diff < bestDiff) {
        best = point;
        bestDiff = diff;
      }
    }
    // GFS alert steps are 6-hourly and AIFS is 3-hourly; they should align
    // exactly. Keep a small tolerance only for provider timestamp quirks.
    return best && bestDiff <= 90 * 60000 ? best : null;
  }

  function classifyAifsPoint(point, precipOverride) {
    if (!point) return null;
    const temp2 = num(point.temperature_2m_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 !== null && humidity !== null ? wetBulb(temp2, humidity) : null;
    const t850 = num(point.temperature_850hpa_c);
    const wind = num(point.wind_speed_10m_kmh);
    const precip = precipOverride !== undefined ? precipOverride
      : num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const snowline = num(point.snowln_m);
    if (temp2 === null && precip === null) return null;
    if (precip === null) return {
      summary: "Yağış verisi yok",
      temp2, wet, t850, wind, precip, snowline
    };
    if (precip < 0.2) return {
      summary: "Yağış yok",
      temp2, wet, t850, wind, precip, snowline
    };
    if (temp2 !== null && temp2 > MAX_SNOW_SURFACE_TEMP_C) return {
      summary: "Yağmur",
      temp2, wet, t850, wind, precip, snowline
    };
    let summary = "Karla karışık yağmur ihtimali";
    if (temp2 !== null && temp2 <= 1.5 && (t850 === null || t850 <= -7)) {
      summary = "Kar ihtimali";
    }
    return { summary, temp2, wet, t850, wind, precip, snowline };
  }

  function aifsSummaryAtTime(doc, targetMs) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, targetMs);
    return classifyAifsPoint(point);
  }

  const CATEGORY_LABEL = { none: "Yağış yok", rain: "Yağmur", mixed: "Karla karışık", snow: "Kar" };
  const HOUR_MS = 3600000;

  function aifsCategory(aifs) {
    if (!aifs) return null;
    if (aifs.summary === "Yağış yok") return "none";
    if (aifs.summary === "Yağmur") return "rain";
    if (aifs.summary === "Kar ihtimali") return "snow";
    if (aifs.summary === "Karla karışık yağmur ihtimali") return "mixed";
    return null; // "Yağış verisi yok": never counts as agreement
  }

  function exactAifsPoint(run, targetMs) {
    if (!run) return null;
    return run.forecast_3_hourly.find(point =>
      Math.abs(Date.parse(point?.valid_time_utc || "") - targetMs) <= 10 * 60000) || null;
  }

  // AIFS gives rain only as 6-hour totals at 00/06/12/18 UTC (the half-steps have
  // temperature and profile but no rain). A 3-hour slice therefore borrows the 6-hour
  // total that contains it, and says so through `window`.
  function aifsSliceAt(doc, stamp) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, stamp);
    if (!point) return null;
    const read = value => num(value?.precipitation_6h_mm ?? value?.precipitation_interval_mm);
    let precip = read(point);
    let window = null;
    if (precip !== null) {
      const span = num(point.precipitation_interval_hours) || 6;
      if (span > 3) window = { from: stamp - span * HOUR_MS, to: stamp, mm: precip };
    } else {
      const next = exactAifsPoint(run, stamp + 3 * HOUR_MS);
      const nextRain = next ? read(next) : null;
      if (nextRain !== null) {
        precip = nextRain;
        window = { from: stamp - 3 * HOUR_MS, to: stamp + 3 * HOUR_MS, mm: nextRain };
      }
    }
    const verdict = classifyAifsPoint(point, precip);
    return verdict ? { ...verdict, window } : null;
  }

  function buildStep(item, scored, aifs, key) {
    const point = item.point;
    const rain = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const humidity = num(point.humidity_2m_percent);
    let cat, level = null, note;
    if (scored) {
      cat = scored.type.includes("Kar ihtimali") ? "snow" : "mixed";
      level = scored.level.toLocaleLowerCase("tr-TR");
      note = conciseReason(scored) || "Sınırlayıcı etken yok";
    } else if (rain === null || rain < 0.2) {
      cat = "none";
      note = "Anlamlı yağış beklenmiyor";
    } else {
      cat = "rain";
      note = "Yağış var ama yüzey sıcaklığı kar için fazla yüksek";
    }
    return {
      key, stamp: item.stamp, startStamp: item.stamp - (item.hours || 3) * HOUR_MS, cat, level,
      score: scored ? scored.score : 0,
      note,
      gfs: {
        temp2, wet: temp2 !== null && humidity !== null ? wetBulb(temp2, humidity) : null,
        t850: num(point.temperature_850hpa_c), wind: num(point.wind_speed_10m_kmh),
        rain, snowline: num(point.snowln ?? point.snowln_m ?? point.snow_level_m)
      },
      aifs,
      aifsCat: aifsCategory(aifs)
    };
  }

  function evaluateForecast(doc, nowMs, seaDocument) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const seaTemperature = usableSeaTemperature(seaDocument, now);
    const raw = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
    const sorted = raw.map(point => ({ point, stamp: Date.parse(point?.valid_time_utc || "") }))
      .filter(item => Number.isFinite(item.stamp)).sort((a, b) => a.stamp - b.stamp);
    // Slice length comes from the data (GFS is 3-hourly): declared interval, else the
    // gap to the previous step, else 3 h.
    const points = sorted.map((item, index) => {
      const declared = num(item.point.precipitation_interval_hours);
      const gap = index ? (item.stamp - sorted[index - 1].stamp) / HOUR_MS : NaN;
      const hours = declared !== null && declared > 0 && declared <= 6 ? declared
        : (gap >= 1 && gap <= 6 ? gap : 3);
      return { ...item, hours };
    }).filter(item => item.stamp >= now - 30 * 60000 && item.stamp <= now + SEVEN_DAYS_MS);

    const snowByDay = new Map();
    const stepsByDay = new Map();
    for (const item of points) {
      const scored = scoreSnowPotential(item.point, seaTemperature);
      const aifs = aifsSliceAt(window.__ISTANBUL_HAVASI_AIFS_DOC__, item.stamp);
      // A slice covers the hours that end at its valid time, so 00:00 belongs to the
      // previous local day (21:00–24:00).
      const key = localDateKey(item.stamp - 1);
      const step = buildStep(item, scored, aifs, key);
      if (!stepsByDay.has(key)) stepsByDay.set(key, []);
      stepsByDay.get(key).push(step);
      if (!scored) continue;
      const candidate = { key, stamp: item.stamp, ...scored, aifs };
      const previous = snowByDay.get(key);
      if (!previous || candidate.score > previous.score ||
          (candidate.score === previous.score && candidate.rain > previous.rain)) {
        snowByDay.set(key, candidate);
      }
    }
    const snowy = step => step.cat === "mixed" || step.cat === "snow";
    const entries = [...stepsByDay.entries()].sort((a, b) => a[1][0].stamp - b[1][0].stamp);
    const days = entries.filter(([, steps]) => steps.some(snowy)).map(([key, steps]) => ({ key, steps }));
    const otherDays = entries.filter(([, steps]) => !steps.some(snowy)).map(([key, steps]) =>
      ({ key, label: steps.some(step => step.cat === "rain") ? "yağmur" : "kuru" }));

    return {
      runId: doc?.run_id_utc || null,
      forecastHorizonHours: num(doc?.forecast_horizon_hours),
      seaTemperature,
      snowAlerts: [...snowByDay.values()].sort((a, b) => a.stamp - b.stamp),
      days,
      otherDays
    };
  }

  function shortSnowLabel(item) {
    if (item.type.includes("Kar ihtimali")) return "Kar";
    if (item.marineSupport) return "Deniz etkili karla karışık yağmur";
    return item.type.includes("Karla karışık") ? "Karla karışık yağmur" : "Kar";
  }

  function shortAifsLabel(summary) {
    if (summary === "Karla karışık yağmur ihtimali") return "Karla karışık yağmur";
    if (summary === "Kar ihtimali") return "Kar";
    return summary || "Veri yok";
  }

  function conciseReason(item) {
    const notes = [];
    if (item.temp2 !== null && item.temp2 > 2.5) notes.push("yüzey sıcaklığı sınırda");
    if (item.wet !== null && item.wet > 0.5) notes.push("wet-bulb pozitif");
    if (item.temp850 !== null && item.temp850 > -7) notes.push("üst seviye soğuğu sınırlı");
    if (item.snowline !== null && item.snowline > 300) notes.push("kar seviyesi yüksek");
    return notes.slice(0, 2).join(" · ");
  }

  const selected = new Map();
  const dayIndex = new Map();

  function hourLabel(ms) {
    const h = localTimeLabel(ms).slice(0, 2);
    return h === "00" ? "24" : h;
  }

  function rangeLabel(first, last) {
    return hourLabel(first.startStamp) + "–" + hourLabel(last.stamp);
  }

  function stepVerdict(step) {
    return CATEGORY_LABEL[step.cat] + (step.level ? " · " + step.level : "");
  }

  // Marker per slice: ✓ same call, ≠ different call, ~ weak signal on one side
  // (uncertain rather than a real disagreement), – no usable AIFS verdict.
  function marker(step) {
    if (!step.aifsCat) return "na";
    if (step.aifsCat === step.cat) return "yes";
    const gfsRain = step.gfs.rain;
    const aifsRain = step.aifs ? step.aifs.precip : null;
    const weak = (step.cat === "none" && aifsRain !== null && aifsRain < 1) ||
      (step.aifsCat === "none" && gfsRain !== null && gfsRain < 1);
    return weak ? "weak" : "no";
  }

  const MARK = { yes: "✓", no: "≠", weak: "~", na: "–" };

  function agreementText(step) {
    const kind = marker(step);
    if (kind === "na") return "AIFS yağış verisi yok";
    if (kind === "yes") return "Modeller aynı fikirde";
    if (kind === "weak") return "Zayıf yağış sinyali · belirsiz";
    return "Modeller ayrışıyor · AIFS: " + CATEGORY_LABEL[step.aifsCat].toLocaleLowerCase("tr-TR");
  }

  function bestStep(steps) {
    return steps.reduce((best, step) => step.score > best.score ? step : best, steps[0]);
  }

  function runs(steps) {
    const out = [];
    for (const step of steps) {
      const last = out[out.length - 1];
      if (last && last.cat === step.cat && last.level === step.level) last.steps.push(step);
      else out.push({ cat: step.cat, level: step.level, steps: [step] });
    }
    return out;
  }

  // Only a real gap is warned about; AIFS 6-hour totals are explained once in the
  // legend and marked with * in the detail.
  function aifsWarning(step) {
    if (!step.aifs) return "Bu saat için AIFS verisi bulunamadı.";
    if (step.aifs.precip === null) return "AIFS bu dilim için yağış vermiyor; 3 saatlik yağış verisi yok.";
    return "";
  }

  const valueText = values => {
    const n = (value, digits, unit) => value === null || value === undefined ? "—" : fmt(value, digits) + unit;
    return n(values.temp2, 1, "°") + " · nem-termometre " + n(values.wet, 1, "°") + " · 850 hPa " +
      n(values.t850, 1, "°") + " · rüzgâr " + n(values.wind, 0, " km/sa") + " · yağış " +
      n(values.rain, 1, values.rainStar ? "* mm" : " mm") +
      " · Snowln " + n(values.snowline, 0, " m");
  };

  function renderDetail(step) {
    const aifs = step.aifs;
    const warning = aifsWarning(step);
    return '<p class="weather-alert-detail-head">' + rangeLabel(step, step) + ' · ' + stepVerdict(step) + '</p>' +
      '<p class="weather-alert-row gfs"><b>GFS</b> ' + valueText(step.gfs) + '</p>' +
      '<p class="weather-alert-row aifs"><b>AIFS</b> ' + (aifs ? valueText({ temp2: aifs.temp2, wet: aifs.wet,
        t850: aifs.t850, wind: aifs.wind, rain: aifs.precip, rainStar: !!aifs.window, snowline: aifs.snowline })
        : "Bu saat için veri yok") + '</p>' +
      '<p class="weather-alert-model-note ' + marker(step) + '">' + step.note + ' · ' + agreementText(step) + '</p>' +
      (warning ? '<p class="weather-alert-warning">⚠ ' + warning + '</p>' : '');
  }

  // One sentence per day: where the snow/mixed-rain slices are and whether AIFS agrees.
  function daySummary(steps) {
    const snowRuns = runs(steps).filter(run => run.cat === "mixed" || run.cat === "snow");
    const where = snowRuns.map(run => rangeLabel(run.steps[0], run.steps[run.steps.length - 1]) + " " +
      CATEGORY_LABEL[run.cat].toLocaleLowerCase("tr-TR") + (run.level ? " (" + run.level + ")" : "")).join(" · ");
    const snowy = steps.filter(step => step.cat === "mixed" || step.cat === "snow");
    const differs = snowy.filter(step => marker(step) === "no");
    let models = "GFS ve AIFS aynı fikirde";
    if (differs.length) {
      models = "AIFS farklı: " + differs.slice(0, 2).map(step => rangeLabel(step, step) + " " +
        CATEGORY_LABEL[step.aifsCat].toLocaleLowerCase("tr-TR")).join(", ") + (differs.length > 2 ? "…" : "");
    } else if (snowy.every(step => marker(step) === "na")) {
      models = "AIFS verisi yok";
    } else if (snowy.some(step => marker(step) !== "yes")) {
      models = "AIFS kısmen uyumlu / belirsiz";
    }
    return { where, models, agree: !differs.length && !snowy.every(step => marker(step) === "na") };
  }

  function renderDay(day) {
    const steps = day.steps;
    dayIndex.set(day.key, day);
    const open = steps.find(step => step.stamp === selected.get(day.key));
    const info = daySummary(steps);
    return '<article class="weather-alert-snow-day" data-day="' + day.key + '">' +
      '<h3 class="weather-alert-time">' + localDayLabel(day.key) + '</h3>' +
      '<p class="weather-alert-summary">' + info.where + '</p>' +
      '<div class="weather-alert-strip" role="group" aria-label="3 saatlik dilimler" style="--n:' + steps.length + '">' +
      steps.map(step => '<button type="button" class="weather-alert-cell cat-' + step.cat +
        (step === open ? ' is-selected' : '') + '" data-day="' + day.key + '" data-stamp="' + step.stamp +
        '" aria-pressed="' + (step === open) + '" aria-label="' + rangeLabel(step, step) + ' ' + stepVerdict(step) + '">' +
        rangeLabel(step, step) + '</button>').join("") + '</div>' +
      '<p class="weather-alert-agree ' + (info.agree ? 'yes' : 'no') + '">' + info.models + '</p>' +
      '<div class="weather-alert-detail"' + (open ? '' : ' hidden') + '>' + (open ? renderDetail(open) : '') + '</div></article>';
  }

  function render(result) {
    const snowSection = $("weather-alerts-snow");
    const status = $("weather-alerts-status");

    if (snowSection) {
      snowSection.hidden = !result.snowAlerts.length;
      const host = $("weather-alerts-snow-days");
      if (host) host.innerHTML = result.days.map(renderDay).join("") +
        (result.otherDays.length ? '<p class="weather-alert-other">Diğer günler: ' +
          result.otherDays.map(day => localDayLabel(day.key) + ' ' + day.label).join(' · ') + '</p>' : '');
    }

    if (status) {
      status.hidden = false;
      const runDate = result.runId ? new Date(result.runId) : null;
      const runText = runDate && Number.isFinite(runDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(runDate) + " TSİ"
        : "—";
      status.textContent = "GFS · MeteoPT" +
        (result.seaTemperature === null ? "" : " · Karadeniz SST " + fmt(result.seaTemperature) + "°C") +
        " · Döngü " + runText;
    }
  }
  async function loadSeaTemperature() {
    try {
      const response = await fetch(SST_URL + "?weather-alerts=" + Date.now(), { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch (_) {
      return null;
    }
  }

  async function loadAifsForecast() {
    for (const url of AIFS_URLS) {
      try {
        const response = await fetch(url + (url.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now(), {
          cache: "no-store",
          mode: url.startsWith("/") ? "same-origin" : "cors"
        });
        if (!response.ok) continue;
        const doc = await response.json();
        if (doc?.models?.aifs?.runs?.length) return doc;
      } catch (_) {}
    }
    return null;
  }

  let lastLoadedAt = 0;
  let loading = false;
  let lastDocument = null;

  async function loadForecast(force) {
    if (loading || (!force && lastLoadedAt && Date.now() - lastLoadedAt < 4 * 60000)) return;
    loading = true;
    let lastError = null;
    try {
      for (const base of GFS_URLS) {
        try {
          const url = base + (base.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now();
          const response = await fetch(url, {
            cache: "no-store",
            mode: base.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) {
            lastError = new Error("GFS HTTP " + response.status);
            continue;
          }
          const doc = await response.json();
          const points = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
          const maxLead = points.reduce((max, point) =>
            Math.max(max, Number(point?.forecast_hour) || 0), 0);
          if (!doc || !["gfs-watch.forecast.v1", "gfs-watch.forecast.v2"].includes(doc.schema) ||
              points.length < 2 || maxLead < 168) {
            lastError = new Error("GFS F168+ tahmin paketi henüz hazır değil.");
            continue;
          }
          const [seaDocument, aifsDocument] = await Promise.all([
            loadSeaTemperature(),
            loadAifsForecast()
          ]);
          window.__ISTANBUL_HAVASI_AIFS_DOC__ = aifsDocument;
          lastDocument = doc;
          lastLoadedAt = Date.now();
          render(evaluateForecast(doc, Date.now(), seaDocument));
          return;
        } catch (error) {
          lastError = error;
        }
      }
      if (!lastDocument) {
        const status = $("weather-alerts-status");
        if (status) {
          status.hidden = false;
          status.textContent = "GFS uzun vadeli tahmin özeti şu anda alınamıyor.";
        }
      }
    } finally {
      loading = false;
    }
    if (lastError) console.warn("UYARILAR GFS özeti:", lastError);
  }

  function init() {
    const button = $("weather-alerts-toggle");
    const panel = $("weather-alerts-panel");
    if (button && panel) {
      button.addEventListener("click", () => {
        const open = button.getAttribute("aria-expanded") !== "true";
        button.setAttribute("aria-expanded", String(open));
        panel.hidden = !open;
        if (open) loadForecast(false);
      });
    }
    const list = $("weather-alerts-snow-days");
    if (list) list.addEventListener("click", event => {
      const cell = event.target.closest && event.target.closest(".weather-alert-cell");
      if (!cell) return;
      const card = cell.closest(".weather-alert-snow-day");
      const day = dayIndex.get(cell.dataset.day);
      const step = day && day.steps.find(item => item.stamp === Number(cell.dataset.stamp));
      if (!card || !step) return;
      const closing = selected.get(day.key) === step.stamp;
      if (closing) selected.delete(day.key); else selected.set(day.key, step.stamp);
      card.querySelectorAll(".weather-alert-cell").forEach(el => {
        const on = !closing && el === cell;
        el.classList.toggle("is-selected", on);
        el.setAttribute("aria-pressed", String(on));
      });
      const detail = card.querySelector(".weather-alert-detail");
      detail.hidden = closing;
      detail.innerHTML = closing ? "" : renderDetail(step);
    });
    loadForecast(true);
    window.setInterval(() => loadForecast(true), 5 * 60000);
  }

  // Pure evaluator is exposed for offline contract tests; the page UI remains private.
  window.__ISTANBUL_HAVASI_ALERTS__ = {
    evaluateForecast, wetBulb, scoreSnowPotential, isNortherly, usableSeaTemperature,
    aifsSummaryAtTime, classifyAifsPoint, buildStep, renderDay, renderDetail, aifsSliceAt, aifsCategory, shortSnowLabel, shortAifsLabel, conciseReason
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
