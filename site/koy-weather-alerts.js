// Seven-day snow/sleet alert panel for the Köy Evi model point (not the Çanakçı station).
(function () {
  "use strict";

  const GFS_URLS = [
    "https://gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev/api/meteopt-f180-live",
    "/api/koy-gfs/meteopt-f180-live"
  ];
  const AIFS_URLS = [
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ai/koy-verification?runs=4",
    "/ai/koy-verification?runs=4"
  ];
  const SST_URL = null; // Do not reuse Istanbul coastal SST for inland Çanakçı.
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

  function isSnowyCategory(category) {
    return category === "mixed" || category === "snow";
  }

  function aifsCategory(aifs) {
    if (!aifs) return null;
    if (aifs.summary === "Yağış yok") return "none";
    if (aifs.summary === "Yağmur") return "rain";
    if (aifs.summary === "Kar ihtimali") return "snow";
    if (aifs.summary === "Karla karışık yağmur ihtimali") return "mixed";
    return null; // "Yağış verisi yok": never counts as agreement
  }

  // AIFS gives rain only as 6-hour totals at its native endpoints (the table shows them
  // the same way: F006, F012, ...). The 3-hour half-steps between them carry temperature
  // and profile but no rain, so they report "no 3-hour rain data" instead of borrowing.
  function aifsSliceAt(doc, stamp) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, stamp);
    if (!point) return null;
    const own = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const verdict = classifyAifsPoint(point, own);
    if (!verdict) return null;
    const span = num(point.precipitation_interval_hours) || 6;
    const window = own !== null && span > 3 ? { from: stamp, to: stamp + span * HOUR_MS, mm: own } : null;
    return { ...verdict, window };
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
      key, stamp: item.stamp, startStamp: item.stamp, endStamp: item.stamp + (item.hours || 3) * HOUR_MS, cat, level,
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
    // Slices follow the model table: the row at 06:00 is the 06:00-09:00 slice. Its length is
    // the gap to the next row (GFS is 3-hourly), else the declared interval, else 3 h.
    const points = sorted.map((item, index) => {
      const declared = num(item.point.precipitation_interval_hours);
      const gap = index + 1 < sorted.length ? (sorted[index + 1].stamp - item.stamp) / HOUR_MS : NaN;
      const hours = gap >= 1 && gap <= 6 ? gap
        : (declared !== null && declared > 0 && declared <= 6 ? declared : 3);
      return { ...item, hours };
    }).filter(item => item.stamp + item.hours * HOUR_MS > now && item.stamp <= now + SEVEN_DAYS_MS);

    const snowByDay = new Map();
    const stepsByDay = new Map();
    for (const item of points) {
      const scored = scoreSnowPotential(item.point, seaTemperature);
      const aifs = aifsSliceAt(window.__KOY_HAVASI_AIFS_DOC__, item.stamp);
      // Same reading as the model table: the row at 06:00 is the 06:00–09:00 slice.
      const key = localDateKey(item.stamp);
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
    const snowy = step => isSnowyCategory(step.cat) || isSnowyCategory(step.aifsCat);
    const entries = [...stepsByDay.entries()].sort((a, b) => a[1][0].stamp - b[1][0].stamp);
    // Include a day when either model independently signals snow or sleet.
    // Otherwise an AIFS-only snow scenario disappears whenever GFS says rain/dry.
    const days = entries.filter(([, steps]) => steps.some(snowy)).map(([key, steps]) => ({ key, steps }));
    const aifsRun = latestAifsRun(window.__ISTANBUL_HAVASI_AIFS_DOC__);
    const aifsCheckedSteps = entries.reduce((count, [, steps]) =>
      count + steps.filter(step => step.aifsCat !== null).length, 0);

    return {
      runId: doc?.run_id_utc || null,
      gfsUpdatedAt: doc?.source_cached_at_utc || doc?.published_at_utc || null,
      forecastHorizonHours: num(doc?.forecast_horizon_hours),
      seaTemperature,
      aifsRunId: aifsRun?.run_id_utc || null,
      aifsCheckedAt: doc?.checked_at_utc || null,
      aifsRefreshError: doc?.aifs_refresh_error || doc?.models?.aifs?.last_error || null,
      aifsCheckedSteps,
      snowAlerts: [...snowByDay.values()].sort((a, b) => a.stamp - b.stamp),
      days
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

  function hourLabel(ms) {
    const h = localTimeLabel(ms).slice(0, 2);
    return h === "00" ? "24" : h;
  }

  function rangeLabel(first, last) {
    return localTimeLabel(first.startStamp).slice(0, 2) + "–" + hourLabel(last.endStamp);
  }

  // ✓ same call, ≠ different call, ~ weak signal on one side, – no usable AIFS verdict.
  function marker(step) {
    if (!step.aifsCat) return "na";
    if (step.aifsCat === step.cat) return "yes";
    const gfsRain = step.gfs.rain;
    const aifsRain = step.aifs ? step.aifs.precip : null;
    const weak = (step.cat === "none" && aifsRain !== null && aifsRain < 1) ||
      (step.aifsCat === "none" && gfsRain !== null && gfsRain < 1);
    return weak ? "weak" : "no";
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

  const KIND_TEXT = { snow: "Kar ihtimali", mixed: "Karla karışık yağmur ihtimali" };

  // Plain-language line for one day: which hours carry which snow chance, and whether AIFS agrees.
  function aifsSnowRuns(steps, kind) {
    const out = [];
    for (const step of steps) {
      if (step.aifsCat !== kind) continue;
      const window = step.aifs?.window;
      const startStamp = Number.isFinite(window?.from) ? window.from : step.startStamp;
      const endStamp = Number.isFinite(window?.to) ? window.to : step.endStamp;
      const last = out[out.length - 1];
      if (last && last.kind === kind && startStamp <= last.endStamp + 30 * 60000) {
        last.endStamp = Math.max(last.endStamp, endStamp);
      } else {
        out.push({ kind, startStamp, endStamp });
      }
    }
    return out;
  }

  function modelDifferenceRuns(steps) {
    const out = [];
    for (const step of steps) {
      if (!isSnowyCategory(step.cat) || !step.aifsCat || marker(step) !== "no") continue;
      const last = out[out.length - 1];
      if (last && last.gfsCat === step.cat && last.aifsCat === step.aifsCat &&
          step.startStamp <= last.endStamp + 30 * 60000) {
        last.endStamp = Math.max(last.endStamp, step.endStamp);
      } else {
        out.push({
          startStamp: step.startStamp,
          endStamp: step.endStamp,
          gfsCat: step.cat,
          aifsCat: step.aifsCat
        });
      }
    }
    return out;
  }

  function modelCategoryPhrase(category) {
    return ({
      snow: "kar ihtimali veriyor",
      mixed: "karla karışık yağmur ihtimali veriyor",
      rain: "yağmur bekliyor",
      none: "yağış beklemiyor"
    })[category] || "tahmin veremiyor";
  }

  function gfsSnowLine(steps) {
    const groups = ["snow", "mixed"].flatMap(kind => {
      const byLevel = new Map();
      for (const run of runs(steps).filter(item => item.cat === kind)) {
        if (!byLevel.has(run.level)) byLevel.set(run.level, []);
        byLevel.get(run.level).push(rangeLabel(run.steps[0], run.steps[run.steps.length - 1]));
      }
      return [...byLevel.entries()].map(([level, ranges]) =>
        ranges.join(" ve ") + " saatlerinde " + level + " olasılıklı " +
        (kind === "snow" ? "kar" : "karla karışık yağmur"));
    });
    return groups.length
      ? "GFS: " + groups.join("; ") + "."
      : "GFS: Bu gün için kar veya karla karışık yağmur ihtimali vermiyor.";
  }

  function aifsSnowLine(steps) {
    const groups = ["snow", "mixed"].flatMap(kind => {
      const ranges = aifsSnowRuns(steps, kind).map(range => rangeLabel(range, range));
      return ranges.length
        ? [ranges.join(" ve ") + " saatlerinde " +
          (kind === "snow" ? "kar" : "karla karışık yağmur") + " ihtimali"]
        : [];
    });
    if (groups.length) return "AIFS: " + groups.join("; ") + ".";
    return steps.some(step => step.aifsCat !== null)
      ? "AIFS: Bu gün için kar veya karla karışık yağmur ihtimali vermiyor."
      : "AIFS: Bu gün için karşılaştırılabilir tahmin verisi yok.";
  }

  function daySummary(steps) {
    const differences = modelDifferenceRuns(steps).slice(0, 2).map(item =>
      rangeLabel(item, item) + " saatlerinde GFS " + modelCategoryPhrase(item.gfsCat) +
      "; AIFS ise " + modelCategoryPhrase(item.aifsCat) + "."
    );
    const lines = [gfsSnowLine(steps), aifsSnowLine(steps)];
    if (differences.length) lines.push("Modellerin ayrıldığı saatler: " + differences.join(" "));
    return lines.join("<br>");
  }

  function renderDay(day) {
    return '<p class="weather-alert-snow-day"><b>' + localDayLabel(day.key) + '</b><br>' +
      daySummary(day.steps) + '</p>';
  }

  // One lead sentence: the strongest slice across all days.
  function leadSentence(days) {
    let best = null, bestDay = null;
    for (const day of days) for (const step of day.steps) {
      if (step.score > 0 && (!best || step.score > best.score)) { best = step; bestDay = day; }
    }
    if (best) {
      return '<p class="weather-alert-lead">GFS\'ye göre en belirgin ihtimal: <b>' + localDayLabel(bestDay.key) + ' ' +
        rangeLabel(best, best) + '</b> saatlerinde ' +
        (best.cat === "snow" ? "kar" : "karla karışık yağmur") +
        ' (' + best.level + ' olasılık).</p>';
    }

    for (const day of days) for (const step of day.steps) {
      if (isSnowyCategory(step.aifsCat) && !isSnowyCategory(step.cat)) {
        const window = step.aifs?.window;
        const event = {
          startStamp: Number.isFinite(window?.from) ? window.from : step.startStamp,
          endStamp: Number.isFinite(window?.to) ? window.to : step.endStamp
        };
        return '<p class="weather-alert-lead">AIFS\'ye göre kar ihtimali: <b>' + localDayLabel(day.key) + ' ' +
          rangeLabel(event, event) + '</b> saatlerinde ' +
          (step.aifsCat === "snow" ? "kar" : "karla karışık yağmur") +
          '. GFS bu saatler için kar ihtimali göstermiyor.</p>';
      }
    }
    return "";
  }

  function render(result) {
    const snowSection = $("weather-alerts-snow");
    const status = $("weather-alerts-status");

    if (snowSection) {
      // A successful forecast load should be distinguishable from a failed
      // alert calculation, even when neither model expects snow or sleet.
      snowSection.hidden = false;
      const host = $("weather-alerts-snow-days");
      if (host) {
        if (result.days.length) {
          host.innerHTML = leadSentence(result.days) + result.days.map(renderDay).join("");
        } else {
          const message = result.aifsCheckedSteps > 0
            ? "Önümüzdeki 7 günde GFS ve AIFS kar veya karla karışık yağmur sinyali üretmiyor."
            : "GFS kar sinyali üretmiyor; AIFS ile eşleşen veri alınamadığı için model karşılaştırması eksik.";
          host.innerHTML = '<p class="weather-alert-snow-day">' + message + '</p>';
        }
      }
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
      const gfsUpdatedDate = result.gfsUpdatedAt ? new Date(result.gfsUpdatedAt) : null;
      const gfsUpdatedText = gfsUpdatedDate && Number.isFinite(gfsUpdatedDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(gfsUpdatedDate) + " TSİ"
        : "—";
      const aifsDate = result.aifsRunId ? new Date(result.aifsRunId) : null;
      const aifsRunText = aifsDate && Number.isFinite(aifsDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(aifsDate) + " TSİ"
        : "veri yok";
      const aifsCheckedDate = result.aifsCheckedAt ? new Date(result.aifsCheckedAt) : null;
      const aifsCheckedText = aifsCheckedDate && Number.isFinite(aifsCheckedDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(aifsCheckedDate) + " TSİ"
        : "—";
      status.textContent = "Köy Evi · GFS MeteoPT" +
        (result.seaTemperature === null ? "" : " · Karadeniz SST " + fmt(result.seaTemperature) + "°C") +
        " · GFS döngü " + runText + " · GFS son kayıt " + gfsUpdatedText +
        " · AIFS " + aifsRunText +
        " · AIFS son kontrol " + aifsCheckedText +
        (result.aifsRefreshError ? " · AIFS yenileme hatası" : "") +
        " · AIFS ile karşılaştırılan saat " + result.aifsCheckedSteps;
    }
  }
  async function loadSeaTemperature() {
    if (!SST_URL) return null;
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
        const lat = Number(doc?.location?.latitude);
        const lon = Number(doc?.location?.longitude);
        if (Math.abs(lat - 40.95568999978863) > 1e-6 ||
            Math.abs(lon - 39.00662467093394) > 1e-6) continue;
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
          const lat = Number(doc?.location?.latitude);
          const lon = Number(doc?.location?.longitude);
          if (!doc || !["koy-gfs.run.v1"].includes(doc.schema) ||
              Math.abs(lat - 40.95568999978863) > 1e-6 ||
              Math.abs(lon - 39.00662467093394) > 1e-6 ||
              doc.forecast_source !== "meteopt" ||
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
      const status = $("weather-alerts-status");
      if (status) {
        status.hidden = false;
        status.textContent = lastDocument
          ? "Yeni Köy GFS/AIFS verisi şu anda alınamıyor; son başarılı tahmin korunuyor."
          : "Köy GFS uzun vadeli tahmin özeti şu anda alınamıyor.";
      }
    } finally {
      loading = false;
    }
    if (lastError) console.warn("KÖY KAR UYARISI GFS özeti:", lastError);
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
    loadForecast(true);
    window.setInterval(() => loadForecast(true), 5 * 60000);
  }

  // Pure evaluator is exposed for offline contract tests; the page UI remains private.
  window.__KOY_HAVASI_ALERTS__ = {
    evaluateForecast, wetBulb, scoreSnowPotential, isNortherly, usableSeaTemperature,
    aifsSummaryAtTime, classifyAifsPoint, buildStep, renderDay, daySummary, leadSentence, aifsSliceAt,
    aifsCategory, aifsSnowRuns, modelDifferenceRuns, modelCategoryPhrase, isSnowyCategory, shortSnowLabel, shortAifsLabel, conciseReason
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
