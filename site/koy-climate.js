(() => {
  "use strict";

  const TZ = "Europe/Istanbul";
  const root = document.querySelector("[data-climate-panel]");
  if (!root) return;
  const API = "https://gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev/api/climate";
  const STATIONS_API = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/climate/month/";
  const LOCATION_KEY = root.dataset.locationKey || "koy";
  const STATION_KEY = root.dataset.stationKey || "canakci";
  const STATION_ID = root.dataset.stationId || "";
  const STATION_LABEL = root.dataset.stationLabel || "MGM Çanakçı";
  const COORDINATES = root.dataset.coordinates || "40.956°N, 39.007°E";
  const EXPECTED_LATITUDE = Number(root.dataset.latitude);
  const EXPECTED_LONGITUDE = Number(root.dataset.longitude);
  const $ = id => root.querySelector("#" + id);
  const MODEL_META = {
    cerra: { label: "CERRA", resolution: "5 km" },
    era5: { label: "ERA5", resolution: "~25 km" },
    era5_land: { label: "ERA5-LAND", resolution: "~11 km" }
  };
  let activeRequest = 0;
  let monthlyData = null;

  const fmt = (value, digits = 1) => {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
    return Number(value).toLocaleString("tr-TR", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  };

  const asNumber = value => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };

  function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
  }

  function monthName(data) {
    if (data?.month_name) return String(data.month_name).toLocaleUpperCase("tr-TR");
    const month = Number(data?.month?.month);
    const year = Number(data?.month?.year);
    if (month >= 1 && month <= 12) {
      return new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: TZ })
        .format(new Date(Date.UTC(year || new Date().getUTCFullYear(), month - 1, 1)))
        .toLocaleUpperCase("tr-TR");
    }
    return "";
  }

  function clearModelValues() {
    [
      ["climate-avg-temp", "—°C"],
      ["climate-month-high", "—°C"],
      ["climate-month-low", "—°C"],
      ["climate-month-precip", "— mm"],
      ["climate-avg-wind", "— km/h"],
      ["climate-max-wind", "— km/h"],
      ["climate-long-title", "LONG TERM · VERİ YÜKLENİYOR"],
      ["climate-min-label", "—"],
      ["climate-avg-label", "avg —°C"],
      ["climate-max-label", "—"],
      ["climate-today-mean", "—°C"],
      ["climate-today-diff", "—"],
      ["climate-record-precip", "— mm"],
      ["climate-record-year", "—"],
      ["climate-today-precip", "— mm"],
      ["climate-precip-ratio", "—"],
      ["climate-anomaly-value", "—"],
      ["climate-anomaly-detail", "—"],
      ["climate-anomaly-source", "—"]
    ].forEach(([id, value]) => setText(id, value));

    const dot = $("climate-now-dot");
    const label = $("climate-now-label");
    if (dot) dot.style.display = "none";
    if (label) {
      label.style.display = "none";
      label.textContent = "now —°C";
      label.classList.remove("stale");
    }
    // Önceki modelin anomali işaretçisi yeni model yüklenirken görünür kalmasın.
    const marker = $("climate-anomaly-bar")?.querySelector("i");
    if (marker) {
      marker.style.left = "50%";
      marker.style.opacity = "0";
    }
  }

  function monthNameFromPeriod(periodDate) {
    const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(periodDate || ""));
    if (!match) return "";
    return new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: "UTC" })
      .format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)))
      .toLocaleUpperCase("tr-TR");
  }

  async function getJSON(url) {
    const response = await fetch(url, {
      cache: "no-store",
      headers: { "Accept": "application/json" }
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_) {
      throw new Error("Sunucu geçerli JSON döndürmedi (HTTP " + response.status + ")");
    }
    if (!payload || typeof payload !== "object") {
      throw new Error("Sunucu beklenmeyen yanıt döndürdü (HTTP " + response.status + ")");
    }
    if (!response.ok) {
      throw new Error(payload.error || ("HTTP " + response.status));
    }
    return payload;
  }

  function renderMonth(monthData) {
    if (!monthData || monthData.ok !== true || !monthData.month) {
      throw new Error("MGM aylık istasyon özeti eksik");
    }
    if (monthData.station?.key !== STATION_KEY) {
      throw new Error("Aylık istasyon verisi yanlış konumdan döndü: " + (monthData.station?.key || "bilinmiyor"));
    }
    if (STATION_ID && String(monthData.station?.station_id || "") !== STATION_ID) {
      throw new Error("MGM istasyon kimliği uyuşmuyor: beklenen " + STATION_ID +
        ", gelen " + (monthData.station?.station_id || "yok"));
    }
    monthlyData = monthData;
    const month = monthData.month;
    const current = monthData.current || {};
    const coverage = monthData.coverage || {};
    const today = monthData.today || {};

    setText("climate-period",
      monthName(monthData) + " · 1–" + month.days_elapsed +
      " · " + STATION_LABEL.toLocaleUpperCase("tr-TR") +
      " GERÇEK İSTASYON ÖLÇÜMLERİ\n" + COORDINATES);

    setText("climate-avg-temp", fmt(month.avg_temp_c) + "°C");
    setText("climate-month-high", fmt(month.high_c) + "°C");
    setText("climate-month-low", fmt(month.low_c) + "°C");
    setText("climate-month-precip", fmt(month.precipitation_mm) + " mm");
    setText("climate-avg-wind", fmt(month.avg_wind_kmh) + " km/h");
    setText("climate-max-wind", fmt(month.max_wind_kmh) + " km/h");

    const stamp = coverage.latest_sample_at_utc || current.fetched_at_utc || monthData.updated_at_utc;
    const stampText = stamp
      ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: TZ, day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit"
        }).format(new Date(stamp)) + " TSİ"
      : "zaman bilgisi yok";
    setText("climate-status",
      STATION_LABEL + " · " +
      "Sıcaklık " + (coverage.temperature_days ?? month.days_with_temperature ?? 0) + "/" +
      month.days_elapsed + " gün · yağış " +
      (coverage.precipitation_days ?? month.days_with_precipitation ?? 0) + "/" +
      month.days_elapsed + " gün · rüzgâr " +
      (coverage.wind_days ?? month.days_with_wind ?? 0) + "/" +
      month.days_elapsed + " gün · " +
      (month.sample_count ?? 0).toLocaleString("tr-TR") +
      " ölçüm · son kayıt " + stampText +
      (current.is_stale ? " · SON ÖLÇÜM ESKİ" : ""));
  }

  function renderLongTerm(data, model) {
    if (!data || data.schema !== "koy-climate.v2" || data.model !== model) {
      throw new Error("Tarihsel model verisi eksik veya model kimliği uyuşmuyor");
    }
    const payloadLocationKey = data.location_key || data.location?.key || null;
    if (payloadLocationKey && payloadLocationKey !== LOCATION_KEY) {
      throw new Error("Tarihsel klimatoloji yanlış konuma ait: " + payloadLocationKey);
    }
    if (Number.isFinite(EXPECTED_LATITUDE) && Number.isFinite(EXPECTED_LONGITUDE) &&
        (!data.location || Math.abs(Number(data.location.latitude) - EXPECTED_LATITUDE) > 0.000001 ||
         Math.abs(Number(data.location.longitude) - EXPECTED_LONGITUDE) > 0.000001)) {
      throw new Error("Tarihsel klimatoloji koordinatları panel konumuyla uyuşmuyor");
    }

    const meta = MODEL_META[model];
    const long = data.long_term || {};
    const normal = data.precipitation_normal_to_date || {};
    const supported = data.supported || {};
    const today = monthlyData?.today || {};
    const current = monthlyData?.current || {};
    const month = monthlyData?.month || {};
    // MGM aylık özeti alınamadıysa ay adı tarihsel verinin kendi tarihinden türetilir;
    // aksi halde başlık "LONG TERM FOR 23 ·" gibi ay adı eksik görünür.
    const monthLabel = monthName(monthlyData) || monthNameFromPeriod(data.period_date);
    const currentTemperature = asNumber(current.temperature_c);
    const todayMean = asNumber(today.mean_temp_c);
    const sameDayAverage = asNumber(long.avg_c);
    // Gece yenilemesi başarısız olduysa tarihsel referans dünün gününe ait kalır.
    const referenceIsStale = Boolean(monthlyData?.period_date && data.period_date &&
      monthlyData.period_date !== data.period_date);

    setText("climate-long-title",
      "LONG TERM FOR " + String(data.period_date || "").slice(8, 10) +
      " " + monthLabel + " · " + meta.label + " · " +
      data.historical_start_year + "–" + data.historical_end_year +
      " · " + meta.resolution + " · " +
      (data.historical_year_count || data.historical_day_sample_count) + " YIL" +
      (referenceIsStale ? " · REFERANS GÜNCEL DEĞİL" : ""));

    const min = asNumber(long.min_c);
    const max = asNumber(long.max_c);
    let position = 50;
    if (min !== null && max !== null && max > min && currentTemperature !== null) {
      position = Math.max(0, Math.min(100, (currentTemperature - min) / (max - min) * 100));
    }

    const dot = $("climate-now-dot");
    const label = $("climate-now-label");
    if (dot) {
      dot.style.display = currentTemperature === null ? "none" : "block";
      dot.style.left = position + "%";
      dot.title = STATION_LABEL + " anlık sıcaklığı";
    }
    if (label) {
      label.style.display = currentTemperature === null ? "none" : "block";
      label.textContent = "MGM now " + fmt(currentTemperature) + "°C";
      // Uçlara yakın değerlerde etiket kartın dışına taşıp kırpılıyordu.
      if (position < 14) {
        label.style.left = "0";
        label.style.right = "auto";
        label.style.transform = "none";
      } else if (position > 86) {
        label.style.left = "auto";
        label.style.right = "0";
        label.style.transform = "none";
      } else {
        label.style.left = position + "%";
        label.style.right = "auto";
        label.style.transform = "";
      }
      // CSS'te hazır duran .stale stili hiç uygulanmıyordu; eski ölçümü işaretle.
      label.classList.toggle("stale", Boolean(current.is_stale));
      if (current.is_stale) label.textContent += " · eski";
    }

    setText("climate-min-label", fmt(long.min_c) + "°C · " + (long.min_year ?? "—"));
    setText("climate-avg-label", "avg " + fmt(long.avg_c) + "°C");
    setText("climate-max-label", fmt(long.max_c) + "°C · " + (long.max_year ?? "—"));

    setText("climate-today-mean",
      todayMean === null ? "—°C" : fmt(todayMean) + "°C");
    const delta = todayMean !== null && sameDayAverage !== null
      ? todayMean - sameDayAverage : null;
    setText("climate-today-diff",
      delta === null ? "Aynı takvim gününün uzun dönem ortalaması yok" :
      (delta >= 0 ? "+" : "") + fmt(delta) +
      "°C · aynı günün uzun dönem ortalamasına göre");

    if (supported.precipitation) {
      setText("climate-record-precip",
        long.record_daily_precipitation_mm === null
          ? "— mm" : fmt(long.record_daily_precipitation_mm) + " mm");
      setText("climate-record-year", long.record_daily_precipitation_year ?? "—");
      const todayPrecip = asNumber(today.precipitation_mm);
      setText("climate-today-precip",
        todayPrecip === null ? "— mm" : fmt(todayPrecip) + " mm");
      const record = asNumber(long.record_daily_precipitation_mm);
      const ratio = record !== null && record > 0 && todayPrecip !== null
        ? todayPrecip / record * 100 : null;
      setText("climate-precip-ratio",
        ratio === null ? "Kayıt karşılaştırması hesaplanamıyor" :
        fmt(ratio, 0) + "% · aynı takvim gününün rekoru");
    } else {
      setText("climate-record-precip", "Desteklenmiyor");
      setText("climate-record-year", "Bu modelde günlük yağış değişkeni yok");
      setText("climate-today-precip",
        today.precipitation_mm == null ? "— mm" : fmt(today.precipitation_mm) + " mm");
      setText("climate-precip-ratio", "Tarihsel yağış karşılaştırması yok");
    }

    setText("climate-anomaly-label",
      monthLabel + " " + (monthlyData?.month?.year || "") + " YAĞIŞ ANOMALİSİ");

    const precipitationCoverage = asNumber(month.precipitation_coverage_percent);
    const requiredCoverage = 65; // Temporary: lowered from 90 while early-month history is incomplete
    if (!supported.precipitation) {
      setText("climate-anomaly-value", "—");
      setText("climate-anomaly-detail",
        "ERA5-Land tarihsel yağış sağlamaz; anomali bu model için hesaplanmaz.");
      setText("climate-anomaly-source", meta.label + " · yağış desteklenmiyor");
    } else if (precipitationCoverage === null || precipitationCoverage < requiredCoverage) {
      setText("climate-anomaly-value", "YETERSİZ VERİ");
      setText("climate-anomaly-detail",
        "Yağış kaydı " + (monthlyData?.coverage?.precipitation_days ?? 0) +
        "/" + (month.days_elapsed ?? 0) + " gün için mevcut (" +
        fmt(precipitationCoverage, 0) +
        "%). Güvenilir anomali için en az " + requiredCoverage +
        "% günlük kapsama gerekli.");
      setText("climate-anomaly-source", "MGM istasyon verisi · eksik günler");
    } else if (normal.normal_mm !== null) {
      const actual = asNumber(month.precipitation_mm);
      const reference = asNumber(normal.normal_mm);
      const anomaly = actual !== null && reference !== null && reference > 0
        ? (actual / reference - 1) * 100 : null;
      setText("climate-anomaly-value",
        anomaly === null ? "—" : (anomaly >= 0 ? "+" : "") + fmt(anomaly) + "%");
      setText("climate-anomaly-detail",
        "MGM aylık yağış " + fmt(actual) + " mm · " +
        "uzun dönem aynı tarihe kadarki normal " + fmt(reference) +
        " mm · " + (normal.years || 0) + " yıllık karşılaştırma");
      setText("climate-anomaly-source",
        "MGM gerçekleşen / " + meta.label + " normali");
      const marker = $("climate-anomaly-bar")?.querySelector("i");
      if (marker && anomaly !== null) {
        marker.style.left = Math.max(3, Math.min(97, 50 + anomaly / 2)) + "%";
        marker.style.opacity = "";
      }
    } else {
      setText("climate-anomaly-value", "—");
      setText("climate-anomaly-detail", "Bu tarih aralığı için yağış normali hesaplanamadı.");
      setText("climate-anomaly-source", meta.label + " · normal hesaplanamadı");
    }
  }

  async function loadModel(model) {
    const requestId = ++activeRequest;
    root.querySelectorAll(".climate-tab").forEach(tab => {
      const active = tab.dataset.model === model;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });

    clearModelValues();
    setText("climate-status", MODEL_META[model].label + " · Cloudflare verileri yükleniyor…");

    const results = await Promise.allSettled([
      getJSON(API + "?location=" + encodeURIComponent(LOCATION_KEY) +
        "&model=" + encodeURIComponent(model) + "&v=2"),
      getJSON(STATIONS_API + encodeURIComponent(STATION_KEY) + "?v=1")
    ]);
    if (requestId !== activeRequest) return;

    const climateResult = results[0];
    const monthResult = results[1];
    if (monthResult.status === "fulfilled") {
      try {
        renderMonth(monthResult.value);
      } catch (error) {
        monthlyData = null;
        console.error("MGM aylık özet:", error);
        setText("climate-status", "MGM aylık istasyon verisi geçersiz");
      }
    } else {
      monthlyData = null;
      console.error("MGM aylık istasyon verisi:", monthResult.reason);
      setText("climate-status", "MGM aylık istasyon verisi alınamadı");
    }

    if (climateResult.status !== "fulfilled") {
      console.error("Köy tarihsel klimatoloji:", climateResult.reason);
      setText("climate-long-title", MODEL_META[model].label + " · TARİHSEL VERİ YOK");
      return;
    }

    const response = climateResult.value;
    if (!response.ok || !response.data) {
      setText("climate-long-title", MODEL_META[model].label + " · TARİHSEL VERİ YOK");
      setText("climate-status", "Cloudflare D1 · " + MODEL_META[model].label + " verisi bulunamadı");
      return;
    }

    try {
      renderLongTerm(response.data, model);
    } catch (error) {
      console.error("Köy tarihsel klimatoloji:", error);
      setText("climate-long-title", MODEL_META[model].label + " · VERİ DOĞRULAMASI BAŞARISIZ");
    }
  }

  root.querySelectorAll(".climate-tab").forEach(tab => {
    tab.addEventListener("click", () => loadModel(tab.dataset.model));
  });

  loadModel("cerra");
})();
