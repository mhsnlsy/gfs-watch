// Expandable weather alerts displayed below the Istanbul Havası live observation board.
(function () {
  "use strict";

  // ECMWF (the same MeteoPT point as the model table) drives the day list; AIFS and the MeteoPT GFS
  // point are shown beside it with the same rules. Each model keeps its own row.
  const ECMWF_URLS = [
    "/api/ecmwf/latest",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ecmwf/latest"
  ];
  const AIFS_URLS = [
    "/ai/verification?runs=4",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ai/verification?runs=4"
  ];
  // Same key as the sea-effect badge and the GFS table, so the page downloads this document once.
  const GFS_URLS = [
    "/gfs/latest?runs=4",
    "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest?runs=4"
  ];
  const SST_URL = "/data/istanbul-north-sst.json";
  const ALERT_HORIZON_HOURS = 15 * 24;
  const ALERT_HORIZON_MS = ALERT_HORIZON_HOURS * 3600000;
  const SST_MAX_AGE_MS = 48 * 3600000;
  // Three-model comparison. The primary model's steps carry the AIFS verdicts; the second scored
  // model keeps its own steps and goes through exactly the same type, settling and level rules.
  const PRIMARY_MODEL = "ECMWF";
  const SECOND_MODEL = "GFS";
  const MODEL_ORDER = ["ECMWF", "AIFS", "GFS"];
  const $ = id => document.getElementById(id);
  const precipitationRules = window.IstanbulHavasiPrecipitationRules;
  if (!precipitationRules || typeof precipitationRules.classify !== "function") {
    throw new Error("Shared precipitation type rules must load before the weather alerts.");
  }
  const finite = value => value !== null && value !== undefined && value !== "" &&
    Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const fmt = value => Number(value).toLocaleString("tr-TR", {
    minimumFractionDigits: 1, maximumFractionDigits: 1
  });

  // Alert hours are written exactly as the model tables print them: the table shows the
  // UTC clock of each valid time (labelled TSİ by product convention), so the day keys and
  // hour labels here use the same clock. Do not convert to real Istanbul time.
  function localDateKey(ms) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(ms));
    const part = type => parts.find(item => item.type === type)?.value || "";
    return part("year") + "-" + part("month") + "-" + part("day");
  }

  function localDayLabel(key) {
    const date = new Date(key + "T12:00:00Z");
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "UTC", weekday: "short", day: "numeric", month: "short"
    }).format(date);
  }

  function localTimeLabel(ms) {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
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
    const rain = num(point.precipitation_3h_mm ?? point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const temp850 = num(point.temperature_850hpa_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 === null || humidity === null ? null : wetBulb(temp2, humidity);
    const snowline = num(point.snowln ?? point.snowln_m ?? point.snow_level_m);
    const wind = num(point.wind_speed_10m_kmh);
    const direction = num(point.wind_direction_10m_deg);
    const wind850 = num(point.wind_speed_850hpa_kmh);
    const direction850 = num(point.wind_direction_850hpa_deg);
    const phase = precipitationRules.classify(rain, temp2, wet, wind);
    if (phase.category !== "snow" && phase.category !== "mixed") return null;

    // The type itself is determined only by precipitation + wet-bulb + 2 m temperature.
    // Upper-air, wind and snowline fields influence the relative signal level, never the type.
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
      else if (wet < 0.5) score += 2.5;
      else if (wet <= 1.0) score += 2.0;
      else if (wet <= 2.0) score += 1.0;
      else if (wet <= 3.0) score += 0.5;
    }
    if (temp2 !== null) {
      if (temp2 < 0) score += 2.0;
      else if (temp2 < 0.5) score += 1.8;
      else if (temp2 <= 1.5) score += 1.7;
      else if (temp2 <= 3.0) score += 1.2;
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

    const northerly = isNortherly(direction) && isNortherly(direction850);
    const northerlyWind = northerly && wind !== null && wind > 20 &&
      wind850 !== null && wind850 > 20;
    const seaVsSurface = seaTemperature !== null && temp2 !== null
      ? seaTemperature - temp2 : null;
    const seaVs850 = seaTemperature !== null && temp850 !== null
      ? seaTemperature - temp850 : null;
    const marineSupport = northerlyWind &&
      seaVsSurface !== null && seaVsSurface >= 0.5 &&
      seaVs850 !== null && seaVs850 >= 5 &&
      temp850 !== null && temp850 <= -2;

    if (marineSupport) {
      score += 1.2;
      if (seaVs850 >= 8) score += 0.8;
    }

    const boundaryLimited = phase.category === "mixed" ||
      (temp2 !== null && temp2 > 2.5) ||
      (wet !== null && wet > 1.2) ||
      (temp850 !== null && temp850 > -5) ||
      (snowline !== null && snowline > 500);
    const type = phase.category === "snow"
      ? (marineSupport ? "Deniz etkili kar ihtimali" : "Kar ihtimali")
      : (marineSupport ? "Deniz etkili sulu kar ihtimali" : "Sulu kar ihtimali");
    const level = score >= 8 && !boundaryLimited ? "Orta" : "Düşük";
    const reasons = [];

    if (marineSupport) {
      reasons.push(
        "10 m'de kuzeyli rüzgâr " + fmt(wind) + " km/sa, 850 hPa'da " +
        fmt(wind850) + " km/sa; deniz suyu " + fmt(seaTemperature) +
        "°C, 850 hPa hava " + fmt(temp850) +
        "°C. Deniz etkisi yağış bantlarını destekleyebilir."
      );
    }
    if (phase.category === "snow") {
      reasons.push(
        "Yağış var; wet-bulb " + fmt(wet) + "°C ve 2 m sıcaklığı " + fmt(temp2) +
        "°C. Wet-bulb 0,9°C veya altında olduğu için kar bekleniyor."
      );
      reasons.push(phase.settling === "sticks"
        ? "2 m sıcaklığı 0,7°C veya altında; kar zeminde tutar."
        : phase.settling === "light"
          ? "2 m sıcaklığı 3,0°C veya altında ve 10 m rüzgârı 10 km/sa veya üzerinde; kar zeminde az tutar."
          : "2 m sıcaklığı 0,7°C'nin üzerinde; modele göre birikim olasılığı düşük, ancak yağışla gelişebilecek yerel soğuma nedeniyle tamamen dışlanamaz.");
    } else {
      reasons.push(
        "Yağış var; wet-bulb " + fmt(wet) + "°C ve 2 m sıcaklığı " + fmt(temp2) +
        "°C. Wet-bulb 0,9°C'nin üzerinde, 2 m sıcaklığı 3,2°C'nin altında olduğu için sulu kar bekleniyor."
      );
    }
    if (temp850 !== null && temp850 > -7) {
      reasons.push("T.850 " + fmt(temp850) + "°C; üst seviyedeki soğuk hava kuvvetli karı sınırlıyor.");
    }
    if (snowline !== null && snowline > 300) {
      reasons.push("Snowln " + Math.round(snowline) + " m; modelin kar seviyesi daha yüksek.");
    }

    return {
      score, category: phase.category, sticks: phase.sticks, settling: phase.settling, type, level,
      temp2, temp850, wet, snowline, rain, wind, direction, wind850, direction850, marineSupport, reasons
    };
  }

  function latestAifsRun(doc) {
    const runs = Array.isArray(doc?.models?.aifs?.runs) ? doc.models.aifs.runs : [];
    return runs
      .filter(run => run?.run_id_utc && Array.isArray(run.forecast_3_hourly) && run.forecast_3_hourly.length)
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc))[0] || null;
  }

  // The AIFS table ends at F180. The same run's native six-hour series continues to F360 with the
  // same surface fields and six-hour totals, so it supplies the points after the table's last row.
  function aifsPoints(run) {
    const table = run.forecast_3_hourly;
    const tableEnd = table.reduce((max, point) =>
      Math.max(max, Date.parse(point?.valid_time_utc || "") || 0), 0);
    const tail = (Array.isArray(run.forecast_6_hourly) ? run.forecast_6_hourly : [])
      .filter(point => Date.parse(point?.valid_time_utc || "") > tableEnd);
    return tail.length ? table.concat(tail) : table;
  }

  function aifsPointAtTime(run, targetMs) {
    if (!run || !Array.isArray(run.forecast_3_hourly) || !Number.isFinite(targetMs)) return null;
    let best = null;
    let bestDiff = Infinity;
    for (const point of aifsPoints(run)) {
      const stamp = Date.parse(point?.valid_time_utc || "");
      if (!Number.isFinite(stamp)) continue;
      const diff = Math.abs(stamp - targetMs);
      if (diff < bestDiff) {
        best = point;
        bestDiff = diff;
      }
    }
    // ECMWF alert steps are 3-hourly (6-hourly after F144) and AIFS is 3-hourly; they should align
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

    const phase = precipitationRules.classify(precip, temp2, wet, wind);
    const summary = ({
      none: "Yağış yok",
      rain: "Yağmur",
      snow: "Kar ihtimali",
      mixed: "Sulu kar ihtimali",
      unknown: precip === null ? "Yağış verisi yok" : "Sıcaklık / wet-bulb verisi yok"
    })[phase.category] || "Tahmin verisi yok";
    return {
      summary, category: phase.category, sticks: phase.sticks, settling: phase.settling,
      temp2, wet, t850, wind, precip, snowline
    };
  }

  function aifsSummaryAtTime(doc, targetMs) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, targetMs);
    return classifyAifsPoint(point);
  }

  const CATEGORY_LABEL = { none: "Yağış yok", rain: "Yağmur", mixed: "Sulu kar", snow: "Kar" };
  const HOUR_MS = 3600000;

  function isSnowyCategory(category) {
    return category === "mixed" || category === "snow";
  }

  function aifsCategory(aifs) {
    if (!aifs) return null;
    if (["none", "rain", "snow", "mixed"].includes(aifs.category)) return aifs.category;
    if (aifs.summary === "Yağış yok") return "none";
    if (aifs.summary === "Yağmur") return "rain";
    if (aifs.summary === "Kar ihtimali") return "snow";
    if (aifs.summary === "Sulu kar ihtimali" || aifs.summary === "Karla karışık yağmur ihtimali") return "mixed";
    return null; // Missing precipitation or thermal diagnostics are never counted as a verdict.
  }

  // AIFS precipitation is published as native six-hour totals at F006, F012, ...
  // Table convention (canonical for the whole site): the row label is the START of the
  // period, so a total shown on the 00 row falls after 00 and covers 00–06. The window is
  // always six hours even when legacy interval metadata is missing or incorrect. The
  // 3-hour rows between native endpoints do not carry their own rain.
  function aifsSliceAt(doc, stamp) {
    const run = latestAifsRun(doc);
    const point = aifsPointAtTime(run, stamp);
    if (!point) return null;
    const own = num(point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const verdict = classifyAifsPoint(point, own);
    if (!verdict) return null;
    const pointStamp = Date.parse(point.valid_time_utc || "");
    const startStamp = Number.isFinite(pointStamp) ? pointStamp : stamp;
    const window = own !== null
      ? { from: startStamp, to: startStamp + 6 * HOUR_MS, mm: own }
      : null;
    return { ...verdict, window };
  }

  function buildStep(item, scored, aifs, key) {
    const point = item.point;
    const rain = num(point.precipitation_3h_mm ?? point.precipitation_6h_mm ?? point.precipitation_interval_mm);
    const temp2 = num(point.temperature_2m_c);
    const humidity = num(point.humidity_2m_percent);
    const wet = temp2 !== null && humidity !== null ? wetBulb(temp2, humidity) : null;
    const phase = precipitationRules.classify(rain, temp2, wet, num(point.wind_speed_10m_kmh));
    let cat, level = null, note;
    if (scored) {
      cat = scored.category;
      level = scored.level.toLocaleLowerCase("tr-TR");
      note = conciseReason(scored) || "Sınırlayıcı etken yok";
    } else if (phase.category === "none") {
      cat = "none";
      note = "Yağış beklenmiyor";
    } else if (phase.category === "rain") {
      cat = "rain";
      note = "Sıcaklık eşikleri yağmuru gösteriyor";
    } else {
      cat = null;
      note = phase.category === "unknown"
        ? "Yağış türünü belirlemek için sıcaklık verisi eksik"
        : "Kar / sulu kar değerlendirmesi yapılamadı";
    }
    return {
      key, stamp: item.stamp, startStamp: item.stamp, endStamp: item.stamp + (item.hours || 3) * HOUR_MS, cat, level,
      score: scored ? scored.score : 0,
      sticks: scored ? scored.sticks : false, settling: scored ? scored.settling : "none",
      note,
      gfs: {
        temp2, wet,
        sticks: scored ? scored.sticks : false, settling: scored ? scored.settling : "none",
        t850: num(point.temperature_850hpa_c), wind: num(point.wind_speed_10m_kmh),
        rain, snowline: num(point.snowln ?? point.snowln_m ?? point.snow_level_m)
      },
      aifs,
      aifsCat: aifsCategory(aifs)
    };
  }

  // A new GFS cycle arrives in parts, so its far hours are missing for a while. Keep the newest cycle
  // for every hour it has and continue with the previous cycles after its last valid time.
  function continuedGfsPoints(points, olderRuns) {
    const stampOf = point => Date.parse(point?.valid_time_utc || "") || 0;
    const out = points.slice();
    let end = out.reduce((max, point) => Math.max(max, stampOf(point)), 0);
    let tailRunId = null;
    const newestFirst = olderRuns.filter(run => run?.run_id_utc && Array.isArray(run.forecast_6_hourly))
      .sort((a, b) => Date.parse(b.run_id_utc) - Date.parse(a.run_id_utc));
    for (const run of newestFirst) {
      const tail = run.forecast_6_hourly.filter(point => stampOf(point) > end);
      // An older cycle that only adds its later end time is not a gap filler.
      if (!tail.length || end - Date.parse(run.run_id_utc) >= 360 * HOUR_MS) continue;
      out.push(...tail);
      end = tail.reduce((max, point) => Math.max(max, stampOf(point)), end);
      tailRunId = tailRunId || run.run_id_utc;
    }
    return { points: out, tailRunId };
  }

  function tailCycleText(runId) {
    const date = runId ? new Date(runId) : null;
    return date && Number.isFinite(date.getTime())
      ? " (sonraki saatler " + new Intl.DateTimeFormat("tr-TR", {
        timeZone: "UTC", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).format(date) + "Z)" : "";
  }

  function forecastSlices(doc, now) {
    const raw = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
    const sorted = raw.map(point => ({ point, stamp: Date.parse(point?.valid_time_utc || "") }))
      .filter(item => Number.isFinite(item.stamp)).sort((a, b) => a.stamp - b.stamp);
    // Slices follow the model table: the row at 06:00 is the 06:00-09:00 slice. Its length is
    // the gap to the next row (ECMWF is 3-hourly up to F144), else the declared interval, else 3 h.
    return sorted.map((item, index) => {
      const declared = num(item.point.precipitation_interval_hours);
      const gap = index + 1 < sorted.length ? (sorted[index + 1].stamp - item.stamp) / HOUR_MS : NaN;
      const hours = gap >= 1 && gap <= 6 ? gap
        : (declared !== null && declared > 0 && declared <= 6 ? declared : 3);
      return { ...item, hours };
    }).filter(item => item.stamp + item.hours * HOUR_MS > now && item.stamp <= now + ALERT_HORIZON_MS);
  }

  function secondModelSteps(doc, now, seaTemperature) {
    const byDay = new Map();
    for (const item of forecastSlices(doc, now)) {
      const key = localDateKey(item.stamp);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(buildStep(item, scoreSnowPotential(item.point, seaTemperature), null, key));
    }
    return byDay;
  }

  // secondDocument: undefined = two-model evaluation, null = second model unavailable.
  function evaluateForecast(doc, nowMs, seaDocument, secondDocument) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const seaTemperature = usableSeaTemperature(seaDocument, now);
    const points = forecastSlices(doc, now);
    const secondByDay = secondDocument === undefined ? null
      : secondModelSteps(secondDocument, now, seaTemperature);

    const snowByDay = new Map();
    const stepsByDay = new Map();
    for (const item of points) {
      const scored = scoreSnowPotential(item.point, seaTemperature);
      const aifs = aifsSliceAt(window.__ISTANBUL_HAVASI_AIFS_DOC__, item.stamp);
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
    const entries = [...stepsByDay.entries()];
    const keys = new Set([...stepsByDay.keys(), ...(secondByDay ? secondByDay.keys() : [])]);
    // Include a day when any model independently signals snow or sleet, otherwise a
    // single-model scenario disappears whenever the others say rain/dry.
    const days = [...keys].sort().map(key => {
      const day = { key, steps: stepsByDay.get(key) || [] };
      if (secondByDay) day.second = secondByDay.get(key) || [];
      return day;
    }).filter(day => day.steps.some(snowy) || (day.second || []).some(snowy));
    const aifsRun = latestAifsRun(window.__ISTANBUL_HAVASI_AIFS_DOC__);
    const aifsCheckedSteps = entries.reduce((count, [, steps]) =>
      count + steps.filter(step => step.aifsCat !== null).length, 0);

    return {
      runId: doc?.run_id_utc || null,
      forecastHorizonHours: num(doc?.forecast_horizon_hours),
      seaTemperature,
      aifsRunId: aifsRun?.run_id_utc || null,
      aifsCheckedAt: window.__ISTANBUL_HAVASI_AIFS_DOC__?.checked_at_utc || doc?.checked_at_utc || null,
      aifsRefreshError: window.__ISTANBUL_HAVASI_AIFS_DOC__?.aifs_refresh_error ||
        window.__ISTANBUL_HAVASI_AIFS_DOC__?.models?.aifs?.last_error || doc?.aifs_refresh_error || null,
      aifsCheckedSteps,
      gfsTailRunId: (PRIMARY_MODEL === "GFS" ? doc : secondDocument)?.tail_run_id_utc || null,
      secondRunId: secondDocument?.run_id_utc || null,
      secondAvailable: Boolean(secondByDay && secondByDay.size),
      snowAlerts: [...snowByDay.values()].sort((a, b) => a.stamp - b.stamp),
      days
    };
  }

  function shortSnowLabel(item) {
    if (item.category === "snow" || item.type === "Kar ihtimali" || item.type === "Deniz etkili kar ihtimali") {
      return item.marineSupport ? "Deniz etkili kar" : "Kar";
    }
    if (item.marineSupport) return "Deniz etkili sulu kar";
    return "Sulu kar";
  }

  function shortAifsLabel(summary) {
    if (summary === "Sulu kar ihtimali" || summary === "Karla karışık yağmur ihtimali") return "Sulu kar";
    if (summary === "Kar ihtimali") return "Kar";
    return summary || "Veri yok";
  }

  function conciseReason(item) {
    const notes = [];
    if (item.category === "snow" && settlingOf(item) === "light") notes.push("kar zeminde az tutar");
    else if (item.category === "snow" && item.sticks) notes.push("kar zeminde tutabilir");
    else if (item.category === "snow") notes.push("kar yağar; yerde birikim ihtimali daha düşük");
    if (item.category === "mixed") notes.push("sulu kar sıcaklık aralığı");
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
      const previousStep = last?.steps[last.steps.length - 1];
      const contiguous = last && step.startStamp <= previousStep.endStamp + 30 * 60000;
      const sameSnowSettling = step.cat !== "snow" ||
        (last?.cat === "snow" && settlingOf(previousStep) === settlingOf(step));
      if (last && last.cat === step.cat && contiguous && sameSnowSettling) {
        // Keep adjacent snow periods together across probability-level changes.
        // The individual levels are rendered as sub-ranges below.
        last.steps.push(step);
      } else {
        out.push({ cat: step.cat, steps: [step] });
      }
    }
    return out;
  }

  function gfsProbabilitySegments(run) {
    const segments = [];
    for (const step of run.steps) {
      const last = segments[segments.length - 1];
      if (last && last.level === step.level &&
          step.startStamp <= last.endStamp + 30 * 60000) {
        last.endStamp = Math.max(last.endStamp, step.endStamp);
      } else {
        segments.push({
          startStamp: step.startStamp,
          endStamp: step.endStamp,
          level: step.level || "belirsiz"
        });
      }
    }
    return segments;
  }

  // Compact, chronological day summary. Adjacent windows with the same verdict are
  // merged so a day reads "03–21 sulu kar · 21–03 kar" instead of one sentence per slice.
  const KIND_SHORT = { snow: "kar", mixed: "sulu kar", rain: "yağmur", none: "yağış yok" };
  const DAY_MS = 24 * HOUR_MS;
  const STICK_TEXT = { yes: "zeminde tutabilir", light: "zeminde az tutar", no: "tutması zor" };
  // Fixtures and older steps only carry the boolean; "sticks" without a state means full settling.
  function settlingOf(item) {
    return item?.settling || (item?.sticks ? "sticks" : "none");
  }
  function stickText(settling) {
    return settling === "sticks" ? STICK_TEXT.yes : settling === "light" ? STICK_TEXT.light : STICK_TEXT.no;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  }

  // A merged window of 24 h or more is written as "gün boyu" — never as a
  // zero-length clock range such as 03–03.
  function spanLabel(item) {
    return item.endStamp - item.startStamp >= DAY_MS - 30 * 60000
      ? "gün boyu" : rangeLabel(item, item);
  }

  function aifsSnowRuns(steps, kind) {
    const out = [];
    const seen = new Set();
    for (const step of steps) {
      if (kind ? step.aifsCat !== kind : !isSnowyCategory(step.aifsCat)) continue;
      const window = step.aifs?.window;
      const startStamp = Number.isFinite(window?.from) ? window.from : step.startStamp;
      const candidateEnd = Number.isFinite(window?.to) ? window.to : null;
      const endStamp = candidateEnd !== null && candidateEnd > startStamp
        ? candidateEnd : startStamp + 6 * HOUR_MS;
      if (seen.has(startStamp)) continue; // two GFS slices can map to one AIFS window
      seen.add(startStamp);
      out.push({ kind: step.aifsCat, startStamp, endStamp, sticks: !!step.aifs?.sticks, settling: settlingOf(step.aifs) });
    }
    return out.sort((a, b) => a.startStamp - b.startStamp);
  }

  // Merge contiguous AIFS six-hour windows that carry the same type and settling verdict.
  function mergedAifsRuns(steps) {
    const out = [];
    for (const range of aifsSnowRuns(steps)) {
      const last = out[out.length - 1];
      if (last && last.kind === range.kind && settlingOf(last) === settlingOf(range) &&
          range.startStamp <= last.endStamp + 30 * 60000) {
        last.endStamp = Math.max(last.endStamp, range.endStamp);
      } else {
        out.push({ ...range });
      }
    }
    return out;
  }

  // AIFS only carries a verdict on its native six-hour endpoints; the GFS slice in
  // between inherits the verdict of the AIFS window that covers it. Without this a
  // whole-day disagreement shows up as scattered 03–06, 09–12 fragments.
  function withAifsCoverage(steps) {
    const windows = steps.filter(step => step.aifsCat && Number.isFinite(step.aifs?.window?.from))
      .map(step => ({ from: step.aifs.window.from, to: step.aifs.window.to, step }));
    return steps.map(step => {
      if (step.aifsCat) return step;
      const cover = windows.find(w => w.from <= step.startStamp && step.startStamp < w.to);
      return cover ? { ...step, aifsCat: cover.step.aifsCat, aifs: cover.step.aifs } : step;
    });
  }

  function modelDifferenceRuns(steps) {
    const out = [];
    for (const step of withAifsCoverage(steps)) {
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
    return KIND_SHORT[category] || "veri yok";
  }

  function gfsSegments(steps) {
    // runs() splits by type and settling; keep everything in clock order.
    return runs(steps).filter(run => isSnowyCategory(run.cat)).map(run => {
      const levels = gfsProbabilitySegments(run);
      const first = run.steps[0];
      const last = run.steps[run.steps.length - 1];
      const notes = [];
      if (levels.length === 1) notes.push(levels[0].level);
      else notes.push(levels.map(item => rangeLabel(item, item) + " " + item.level).join(", "));
      if (run.cat === "snow") {
        const kinds = run.steps.map(step => settlingOf(step.gfs));
        notes.push(kinds.every(kind => kind === "sticks") ? STICK_TEXT.yes
          : kinds.every(kind => kind !== "none") ? STICK_TEXT.light : STICK_TEXT.no);
      }
      return {
        startStamp: first.startStamp, endStamp: last.endStamp,
        text: spanLabel({ startStamp: first.startStamp, endStamp: last.endStamp }) + " " +
          KIND_SHORT[run.cat] + " (" + notes.join("; ") + ")"
      };
    });
  }

  function gfsSnowLine(steps) {
    const parts = gfsSegments(steps).map(item => item.text);
    return parts.length ? parts.join(" · ") : "kar / sulu kar yok";
  }

  function aifsSnowLine(steps) {
    const parts = mergedAifsRuns(steps).map(range =>
      spanLabel(range) + " " + KIND_SHORT[range.kind] +
      (range.kind === "snow" ? " (" + stickText(settlingOf(range)) + ")" : "")
    );
    if (parts.length) return parts.join(" · ");
    return steps.some(step => step.aifsCat !== null) ? "kar / sulu kar yok" : "veri yok";
  }

  function modelRow(name, text, quiet) {
    return '<span class="weather-alert-model-row' + (quiet ? ' is-quiet' : '') + '">' +
      '<span class="weather-alert-model">' + name + '</span>' +
      '<span class="weather-alert-model-text">' + escapeHtml(text) + '</span></span>';
  }

  // Strongest verdict of a model inside one time window (snow > sleet > rain > dry).
  const CATEGORY_RANK = { none: 0, rain: 1, mixed: 2, snow: 3 };
  function verdictIn(items, startStamp, endStamp) {
    let verdict = null;
    for (const item of items) {
      if (!item.cat || item.startStamp >= endStamp || item.endStamp <= startStamp) continue;
      if (!verdict || CATEGORY_RANK[item.cat] > CATEGORY_RANK[verdict.cat]) {
        verdict = { cat: item.cat, mm: (verdict ? verdict.mm : 0) + (item.mm || 0) };
      } else verdict.mm += item.mm || 0;
    }
    return verdict;
  }
  function scoredVerdicts(steps) {
    return steps.map(step => ({
      cat: step.cat, mm: step.gfs?.rain, startStamp: step.startStamp, endStamp: step.endStamp
    }));
  }
  function aifsVerdicts(steps) {
    return steps.filter(step => step.aifsCat).map(step => {
      const window = step.aifs?.window;
      const startStamp = Number.isFinite(window?.from) ? window.from : step.startStamp;
      return {
        cat: step.aifsCat, mm: step.aifs?.precip, startStamp,
        endStamp: Number.isFinite(window?.to) ? window.to : startStamp + 6 * HOUR_MS
      };
    });
  }
  function modelVerdicts(steps, second) {
    return {
      [PRIMARY_MODEL]: scoredVerdicts(steps), AIFS: aifsVerdicts(steps), [SECOND_MODEL]: scoredVerdicts(second)
    };
  }

  // Hours where at least one model expects snow/sleet and another expects something else. As in the
  // two-model rule, a dry model is not a disagreement while the wintry signal is below 1 mm.
  function threeModelDifferences(steps, second) {
    const verdicts = modelVerdicts(steps, second);
    const out = [];
    for (const slice of (steps.length ? steps : second)) {
      const views = MODEL_ORDER.map(name => ({ name, verdict: verdictIn(verdicts[name], slice.startStamp, slice.endStamp) }))
        .filter(view => view.verdict);
      const wintry = views.filter(view => isSnowyCategory(view.verdict.cat));
      if (!wintry.length) continue;
      const strongest = Math.max(...wintry.map(view => view.verdict.mm));
      const differs = views.some(view => view.verdict.cat !== wintry[0].verdict.cat &&
        (view.verdict.cat !== "none" || strongest >= 1));
      if (!differs) continue;
      const text = views.map(view => view.name + " " + KIND_SHORT[view.verdict.cat]).join(", ");
      const last = out[out.length - 1];
      if (last && last.text === text && slice.startStamp <= last.endStamp + 30 * 60000) {
        last.endStamp = Math.max(last.endStamp, slice.endStamp);
      } else out.push({ startStamp: slice.startStamp, endStamp: slice.endStamp, text });
    }
    return out;
  }

  function scoredModelRow(name, steps) {
    const known = steps.some(step => step.cat !== null);
    return modelRow(name, known ? gfsSnowLine(steps) : "veri yok", !gfsSegments(steps).length);
  }

  function daySummary(steps, second) {
    const aifsRow = modelRow("AIFS", aifsSnowLine(steps), !mergedAifsRuns(steps).length);
    let rows, differences;
    if (second) {
      const byModel = {
        [PRIMARY_MODEL]: scoredModelRow(PRIMARY_MODEL, steps), AIFS: aifsRow,
        [SECOND_MODEL]: scoredModelRow(SECOND_MODEL, second)
      };
      rows = MODEL_ORDER.map(name => byModel[name]);
      differences = threeModelDifferences(steps, second).slice(0, 3).map(item => spanLabel(item) + " " + item.text);
    } else {
      rows = [modelRow(PRIMARY_MODEL, gfsSnowLine(steps), !gfsSegments(steps).length), aifsRow];
      differences = modelDifferenceRuns(steps).slice(0, 2).map(item =>
        spanLabel(item) + " " + PRIMARY_MODEL + " " + modelCategoryPhrase(item.gfsCat) +
        ", AIFS " + modelCategoryPhrase(item.aifsCat)
      );
    }
    if (differences.length) {
      rows.push('<span class="weather-alert-diff">Ayrışma: ' +
        escapeHtml(differences.join(" · ")) + '</span>');
    }
    return rows.join("");
  }

  function renderDay(day) {
    return '<div class="weather-alert-snow-day"><b class="weather-alert-day-name">' +
      localDayLabel(day.key) + '</b>' + daySummary(day.steps, day.second) + '</div>';
  }

  // One lead sentence: the strongest slice of the scored models across all days, with the
  // other models' view of the same hours.
  function leadSentence(days) {
    let best = null, bestDay = null, bestModel = PRIMARY_MODEL;
    for (const day of days) {
      for (const [model, steps] of [[PRIMARY_MODEL, day.steps], [SECOND_MODEL, day.second || []]]) {
        for (const step of steps) {
          if (step.score > 0 && (!best || step.score > best.score)) { best = step; bestDay = day; bestModel = model; }
        }
      }
    }
    if (best) {
      const kind = KIND_SHORT[best.cat];
      const verdicts = modelVerdicts(bestDay.steps, bestDay.second || []);
      const otherViews = MODEL_ORDER.filter(name => name !== bestModel).map(name => {
        const verdict = verdictIn(verdicts[name], best.startStamp, best.endStamp);
        if (!verdict) return "";
        if (verdict.cat === best.cat) return " " + name + " de aynı saatlerde " + kind + " veriyor.";
        return " " + name + " bu saatlerde " +
          (verdict.cat === "none" ? "yağış beklemiyor." : KIND_SHORT[verdict.cat] + " bekliyor.");
      }).join("");
      return '<p class="weather-alert-lead">En belirgin ihtimal (' + bestModel + '): <b>' +
        localDayLabel(bestDay.key) + ' ' + rangeLabel(best, best) + ' ' + kind + '</b>, ' +
        best.level + ' olasılık' +
        (best.cat === "snow" ? (", " + stickText(settlingOf(best)) + ".") : ".") +
        otherViews + '</p>';
    }

    for (const day of days) for (const step of day.steps) {
      if (isSnowyCategory(step.aifsCat) && !isSnowyCategory(step.cat)) {
        const window = step.aifs?.window;
        const event = {
          startStamp: Number.isFinite(window?.from) ? window.from : step.startStamp,
          endStamp: Number.isFinite(window?.to) ? window.to : step.endStamp
        };
        return '<p class="weather-alert-lead">Yalnızca AIFS: <b>' + localDayLabel(day.key) + ' ' +
          rangeLabel(event, event) + ' ' + KIND_SHORT[step.aifsCat] + '</b>' +
          (step.aifsCat === "snow" ? (", " + stickText(settlingOf(step.aifs))) : "") +
          '. ' + (day.second && day.second.length ? MODEL_ORDER.filter(name => name !== "AIFS").join(" ve ") : PRIMARY_MODEL) +
          ' bu saatlerde kar göstermiyor.</p>';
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
          const message = result.aifsCheckedSteps > 0 && result.secondAvailable
            ? "Önümüzdeki 15 günde ECMWF, AIFS ve GFS kar veya sulu kar sinyali üretmiyor."
            : PRIMARY_MODEL + " kar sinyali üretmiyor; " +
              [result.aifsCheckedSteps > 0 ? "" : "AIFS", result.secondAvailable ? "" : SECOND_MODEL].filter(Boolean).join(" ve ") +
              " verisi alınamadığı için model karşılaştırması eksik.";
          host.innerHTML = '<p class="weather-alert-snow-day">' + message + '</p>';
        }
      }
    }

    if (status) {
      status.hidden = false;
      const runDate = result.runId ? new Date(result.runId) : null;
      const runText = runDate && Number.isFinite(runDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          // Döngü saati model tablosundaki gibi UTC ("06:00Z").
          timeZone: "UTC", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(runDate) + "Z"
        : "—";
      const secondDate = result.secondRunId ? new Date(result.secondRunId) : null;
      const secondRunText = secondDate && Number.isFinite(secondDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "UTC", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(secondDate) + "Z"
        : "veri yok";
      const aifsDate = result.aifsRunId ? new Date(result.aifsRunId) : null;
      const aifsRunText = aifsDate && Number.isFinite(aifsDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          // Döngü saati model tablosundaki gibi UTC ("06:00Z").
          timeZone: "UTC", day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(aifsDate) + "Z"
        : "veri yok";
      const aifsCheckedDate = result.aifsCheckedAt ? new Date(result.aifsCheckedAt) : null;
      const aifsCheckedText = aifsCheckedDate && Number.isFinite(aifsCheckedDate.getTime())
        ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(aifsCheckedDate) + " TSİ"
        : "—";
      status.textContent = "ECMWF ve GFS · MeteoPT" +
        (result.seaTemperature === null ? "" : " · Karadeniz SST " + fmt(result.seaTemperature) + "°C") +
        " · ECMWF döngü " + runText + " · GFS döngü " + secondRunText + tailCycleText(result.gfsTailRunId) + " · AIFS " + aifsRunText +
        " · AIFS son kontrol " + aifsCheckedText +
        (result.aifsRefreshError ? " · AIFS yenileme hatası" : "") +
        " · AIFS ile karşılaştırılan saat " + result.aifsCheckedSteps;
    }
  }
  async function loadSeaTemperature() {
    try {
      const response = await sharedFetchFor(SST_URL)(SST_URL + "?weather-alerts=" + Date.now(), { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch (_) {
      return null;
    }
  }

  // Aynı sayfadaki diğer modüllerle tek ağ isteği paylaşılır (shared-fetch.js).
  function sharedFetchFor(key) {
    return typeof window.istanbulSharedFetch === "function"
      ? (url, init) => window.istanbulSharedFetch(key, url, init)
      : fetch;
  }

  async function loadAifsForecast() {
    for (const url of AIFS_URLS) {
      try {
        const response = await sharedFetchFor(url)(url + (url.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now(), {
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

  function gfsDocument(doc) {
    const older = (Array.isArray(doc.comparison_runs) ? doc.comparison_runs : [])
      .filter(run => Date.parse(run?.run_id_utc || "") < Date.parse(doc.run_id_utc || ""));
    const continued = continuedGfsPoints(doc.forecast_6_hourly, older);
    return { run_id_utc: doc.run_id_utc, tail_run_id_utc: continued.tailRunId, forecast_6_hourly: continued.points };
  }

  async function loadGfsForecast() {
    for (const url of GFS_URLS) {
      try {
        const response = await sharedFetchFor(url)(url + "&weather-alerts=" + Date.now(), {
          cache: "no-store",
          mode: url.startsWith("/") ? "same-origin" : "cors"
        });
        if (!response.ok) continue;
        const doc = await response.json();
        if (doc?.schema === "gfs-watch.forecast.v1" && doc.forecast_6_hourly?.length) return gfsDocument(doc);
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
      for (const base of ECMWF_URLS) {
        try {
          const url = base + (base.includes("?") ? "&" : "?") + "weather-alerts=" + Date.now();
          const response = await sharedFetchFor(base)(url, {
            cache: "no-store",
            mode: base.startsWith("/") ? "same-origin" : "cors"
          });
          if (!response.ok) {
            lastError = new Error("ECMWF HTTP " + response.status);
            continue;
          }
          const doc = await response.json();
          const points = Array.isArray(doc?.forecast_6_hourly) ? doc.forecast_6_hourly : [];
          const maxLead = points.reduce((max, point) =>
            Math.max(max, Number(point?.forecast_hour) || 0), 0);
          if (!doc || doc.schema !== "gfs-watch.ecmwf-eps.v1" || points.length < 2 || maxLead < ALERT_HORIZON_HOURS) {
            lastError = new Error("ECMWF F360 tahmin paketi henüz hazır değil.");
            continue;
          }
          const [seaDocument, aifsDocument, gfsDocument] = await Promise.all([
            loadSeaTemperature(),
            loadAifsForecast(),
            loadGfsForecast()
          ]);
          window.__ISTANBUL_HAVASI_AIFS_DOC__ = aifsDocument;
          lastDocument = doc;
          lastLoadedAt = Date.now();
          render(evaluateForecast(doc, Date.now(), seaDocument, gfsDocument));
          return;
        } catch (error) {
          lastError = error;
        }
      }
      if (!lastDocument) {
        const status = $("weather-alerts-status");
        if (status) {
          status.hidden = false;
          status.textContent = "ECMWF uzun vadeli tahmin özeti şu anda alınamıyor.";
        }
      }
    } finally {
      loading = false;
    }
    if (lastError) console.warn("UYARILAR ECMWF özeti:", lastError);
  }

  function init() {
    if (typeof window.initWeatherAlertsShare === "function") {
      window.initWeatherAlertsShare({
        buttonId: "weather-alerts-share-button",
        containerId: "weather-alerts",
        shareTitle: "İstanbul Havası · 15 günlük kar uyarısı",
        shareLabel: "İstanbul Havası · 15 günlük kar / sulu kar uyarısı",
        filename: "istanbul-havasi-15-gunluk-kar-uyarisi.png"
      });
    }
    const button = $("weather-alerts-toggle");
    const panel = $("weather-alerts-panel");
    if (button && panel) {
      button.addEventListener("click", () => {
        const open = button.getAttribute("aria-expanded") !== "true";
        button.setAttribute("aria-expanded", String(open));
        panel.hidden = !open;
        if (open) loadForecast(false);
      });

      // Deep links (including shared alert URLs) must open the accordion.
      // The initial hash is already present on first load, so handle it here
      // as well as listening for later in-page hash changes.
      const expandForAlertsHash = () => {
        if (window.location.hash !== "#weather-alerts") return;
        button.setAttribute("aria-expanded", "true");
        panel.hidden = false;
        loadForecast(false);
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            const target = $("weather-alerts");
            if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        });
      };
      window.addEventListener("hashchange", expandForAlertsHash);
      expandForAlertsHash();
    }
    loadForecast(true);
    let polledAt = Date.now();
    const poll = () => { if (document.hidden) return; polledAt = Date.now(); loadForecast(true); };
    window.setInterval(poll, 5 * 60000);
    document.addEventListener("visibilitychange", () => { if (Date.now() - polledAt >= 5 * 60000) poll(); });
  }

  // Pure evaluator is exposed for offline contract tests; the page UI remains private.
  window.__ISTANBUL_HAVASI_ALERTS__ = {
    gfsDocument,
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
