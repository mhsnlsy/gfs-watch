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
  const COORDINATES = root.dataset.coordinates || "";
  const EXPECTED_LATITUDE = Number(root.dataset.latitude);
  const EXPECTED_LONGITUDE = Number(root.dataset.longitude);
  const $ = id => root.querySelector("#" + id);
  const MODEL_META = {
    cerra: { label: "CERRA", resolution: "5 km" },
    era5: { label: "ERA5", resolution: "~25 km" },
    era5_land: { label: "ERA5-LAND", resolution: "~11 km" }
  };
  let activeRequest = 0;
  let monthlyData = null; // Month currently displayed in the six summary cards.
  let currentMonthData = null; // Live month retained for today's metrics and daily climatology.
  let selectedMonth = null; // null = current month; otherwise one historical month.
  let selectedMonthRequest = 0;
  let cachedLongTermData = null;
  let activeLongTermModel = "cerra";
  let sameDayAverageC = null;
  let longTermComparisonReady = false;
  let monthlyRefreshInFlight = false;
  let selectedDay = null; // null = today; otherwise { date, row } = the stored previous-day snapshot.
  let selectedDayRequest = 0;

  // What the right-hand panel shows: live today, or the stored snapshot of the previous day.
  function viewState() {
    if (selectedDay && selectedDay.row) {
      const row = selectedDay.row;
      return {
        past: true,
        today: {
          mean_temp_c: row.mean_temperature_c,
          temperature_samples: row.temperature_samples,
          precipitation_mm: row.precipitation_mm,
          precipitation_complete: row.precipitation_complete,
          last_sample_at_utc: row.last_sample_at_utc
        },
        current: { temperature_c: row.mean_temperature_c }
      };
    }
    return { past: false, today: currentMonthData?.today || {}, current: currentMonthData?.current || {} };
  }

  function dayLabel(date) {
    const [y, m, d] = String(date).split("-").map(Number);
    return new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(y, m - 1, d)));
  }

  function applyDayLabels() {
    const past = Boolean(selectedDay && selectedDay.row);
    setText("climate-today-label", past ? "Dünün ortalama sıcaklığı" : "Bugünün ortalama sıcaklığı");
    setText("climate-precip-label", past ? "Dün ölçülen yağış · TSİ 00:00–24:00" : "Bugün ölçülen yağış · TSİ 00:00'dan itibaren");
    if (past) {
      setText("climate-today-updated", "Kayıtlı özet · " + dayLabel(selectedDay.date) + " (TSİ)");
    }
    const prev = $("climate-prev-day");
    const current = $("climate-current-day");
    if (prev) prev.hidden = Boolean(selectedDay);
    if (current) current.hidden = !selectedDay;
    const anomaly = root.querySelector(".climate-anomaly");
    if (anomaly) anomaly.hidden = Boolean(selectedMonth || selectedDay);
  }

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

  function renderTodayTemperature() {
    const view = viewState();
    const todayMean = asNumber(view.today.mean_temp_c);
    setText("climate-today-mean",
      todayMean === null ? "— °C" : fmt(todayMean, 2) + " °C");

    const todaySampleCount = Number(
      view.today.temperature_samples ?? view.today.sample_count
    );
    setText("climate-today-count",
      Number.isFinite(todaySampleCount) && todaySampleCount > 0
        ? todaySampleCount.toLocaleString("tr-TR") + " ölçüm · 2 dk aralıklarla"
        : "— ölçüm · 2 dk aralıklarla");

    if (!longTermComparisonReady) {
      setText("climate-today-diff", "Uzun dönem karşılaştırması yükleniyor…");
      return;
    }

    const delta = todayMean !== null && sameDayAverageC !== null
      ? todayMean - sameDayAverageC : null;
    setText("climate-today-diff",
      delta === null ? "Aynı takvim gününün uzun dönem ortalaması yok" :
      (delta >= 0 ? "+" : "") + fmt(delta) +
      " °C · aynı günün uzun dönem ortalamasına göre");
    applyDayLabels();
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
    }
  }

  async function getJSON(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, {
        cache: "no-store",
        signal: controller.signal,
        headers: { "Accept": "application/json" }
      });
      const text = await response.text();
      let document;
      try {
        document = JSON.parse(text);
      } catch (_) {
        throw new Error("Sunucu geçerli JSON döndürmedi (HTTP " + response.status + ")");
      }
      if (!response.ok) {
        throw new Error(document.error || ("HTTP " + response.status));
      }
      return document;
    } finally {
      clearTimeout(timeout);
    }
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
    renderTodayTemperature();

    const formatClock = value => {
      if (!value) return "—";
      const date = new Date(value);
      if (!Number.isFinite(date.getTime())) return "—";
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit",
        hourCycle: "h23"
      }).format(date) + " TSİ";
    };
    const liveMonth = currentMonthData || (monthData.is_current_month !== false ? monthData : null);
    const lastSampleAt = liveMonth?.today?.last_sample_at_utc ||
      liveMonth?.coverage?.latest_sample_at_utc || null;
    setText("climate-today-updated",
      "Son ölçüm: " + formatClock(lastSampleAt) +
      " · veri kontrolü: " + formatClock(liveMonth?.updated_at_utc || monthData.updated_at_utc));

    const month = monthData.month;
    const current = monthData.current || {};
    const coverage = monthData.coverage || {};
    const periodLabel = monthName(monthData);
    const currentPeriod = monthData.is_current_month !== false;

    setText("climate-kicker", currentPeriod
      ? "BU AY & UZUN DÖNEM"
      : periodLabel + " " + month.year + " · GERÇEKLEŞEN VERİLER");
    setText("climate-source-note",
      (currentPeriod ? "Bu ay" : periodLabel + " " + month.year) +
      ": " + STATION_LABEL + " gerçek ölçümleri · Long term: seçili yeniden analiz modeli");
    setText("climate-period",
      periodLabel + " " + month.year + " · 1–" + month.days_elapsed +
      " · " + STATION_LABEL.toLocaleUpperCase("tr-TR") +
      " GERÇEK İSTASYON ÖLÇÜMLERİ\n" + COORDINATES);
    updateMonthControls();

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
    const snapshotTime = monthData.snapshot?.period_end_local
      ? new Intl.DateTimeFormat("tr-TR", {
          timeZone: TZ, day: "2-digit", month: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).format(new Date(monthData.snapshot.period_end_local)) + " TSİ"
      : null;
    setText("climate-status",
      (snapshotTime ? "AY SONU SNAPSHOT · " + snapshotTime + " · " : "") +
      STATION_LABEL + " · " +
      "Sıcaklık " + (coverage.temperature_days ?? month.days_with_temperature ?? 0) + "/" +
      month.days_elapsed + " gün · yağış " +
      (coverage.precipitation_days ?? month.days_with_precipitation ?? 0) + "/" +
      month.days_elapsed + " gün · rüzgâr " +
      (coverage.wind_days ?? month.days_with_wind ?? 0) + "/" +
      month.days_elapsed + " gün · " +
      (month.sample_count ?? 0).toLocaleString("tr-TR") +
      " ölçüm · son kayıt " + stampText +
      (monthData.is_current_month !== false && current.is_stale ? " · SON ÖLÇÜM ESKİ" : ""));
  }

  function renderLongTerm(data, model) {
    if (!data || data.schema !== "koy-climate.v2" || data.model !== model) {
      throw new Error("Tarihsel model verisi eksik veya model kimliği uyuşmuyor");
    }
    const payloadLocationKey = data.location_key || data.location?.key || null;
    if (payloadLocationKey && payloadLocationKey !== LOCATION_KEY) {
      throw new Error("Tarihsel klimatoloji yanlış konuma ait: " + payloadLocationKey);
    }
    // Genel API yanıtlarında Köy koordinatı silinir (null); varsa ve uyuşmuyorsa reddedilir.
    const hasPoint = data.location && data.location.latitude !== null && data.location.latitude !== undefined &&
      data.location.longitude !== null && data.location.longitude !== undefined;
    if (Number.isFinite(EXPECTED_LATITUDE) && Number.isFinite(EXPECTED_LONGITUDE) &&
        (!data.location || (hasPoint && (Math.abs(Number(data.location.latitude) - EXPECTED_LATITUDE) > 0.000001 ||
         Math.abs(Number(data.location.longitude) - EXPECTED_LONGITUDE) > 0.000001)))) {
      throw new Error("Tarihsel klimatoloji koordinatları panel konumuyla uyuşmuyor");
    }

    const meta = MODEL_META[model];
    const long = data.long_term || {};
    const normal = data.precipitation_normal_to_date || {};
    const supported = data.supported || {};
    const view = viewState();
    const today = view.today;
    const current = view.current;
    const month = currentMonthData?.month || {};
    const monthLabel = view.past
      ? monthName({ month: { month: Number(String(data.period_date || "").slice(5, 7)) } })
      : monthName(currentMonthData);
    const currentTemperature = asNumber(current.temperature_c);
    sameDayAverageC = asNumber(long.avg_c);
    longTermComparisonReady = true;
    renderTodayTemperature();

    setText("climate-long-title",
      "LONG TERM FOR " + String(data.period_date || "").slice(8, 10) +
      " " + monthLabel + " · " + meta.label + " · " +
      data.historical_start_year + "–" + data.historical_end_year +
      " · " + meta.resolution + " · " +
      (data.historical_year_count || data.historical_day_sample_count) + " YIL");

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
      label.style.left = position + "%";
      label.textContent = (view.past ? "MGM ort. " : "MGM now ") + fmt(currentTemperature) + "°C";
    }

    setText("climate-min-label", fmt(long.min_c) + "°C · " + (long.min_year ?? "—"));
    setText("climate-avg-label", "avg " + fmt(long.avg_c) + "°C");
    setText("climate-max-label", fmt(long.max_c) + "°C · " + (long.max_year ?? "—"));

    if (supported.precipitation) {
      setText("climate-record-precip",
        long.record_daily_precipitation_mm === null
          ? "— mm" : fmt(long.record_daily_precipitation_mm) + " mm");
      setText("climate-record-year", long.record_daily_precipitation_year ?? "—");
      const todayPrecip = asNumber(today?.precipitation_mm);
      const todayRainVerified = today?.precipitation_complete === true && todayPrecip !== null;
      setText("climate-today-precip",
        todayRainVerified ? fmt(todayPrecip) + " mm" : "— mm");
      const record = asNumber(long.record_daily_precipitation_mm);
      const ratio = record !== null && record > 0 && todayRainVerified
        ? todayPrecip / record * 100 : null;
      const rainInvalidReason = String(today?.precipitation_invalid_reason || "");
      const rainInvalidLabels = {
        "missing-baseline": "başlangıç sayaç ölçümü eksik",
        "poll-gap-over-15-minutes": "15 dakikayı aşan kayıt boşluğu",
        "poll-gap-over-60-minutes": "60 dakikayı aşan kayıt boşluğu",
        "long-interval-crosses-local-midnight": "uzun kayıt aralığı TSİ gün sınırını geçiyor",
        "long-gap-crosses-mgm-counter-reset": "uzun kayıt aralığı MGM sayaç sıfırlamasına denk geliyor",
        "counter-increment-crosses-local-midnight": "sayaç artışı gece yarısını geçtiği için iki güne ayrılamıyor",
        "long-interval-missing-mgm-1h-cross-check": "uzun aralık için MGM 1 saatlik doğrulama verisi yok",
        "counter-increment-exceeds-mgm-1h-rainfall": "sayaç artışı MGM 1 saatlik yağış ölçümünü aşıyor",
        "unexpected-counter-reset": "MGM yağış sayacı beklenmeyen saatte sıfırlandı",
        "local-day-total-exceeds-mgm-24h-rainfall": "günlük toplam MGM 24 saatlik ölçümünden yüksek",
        "rainfall-interval-unverified": "yağış ölçüm aralığı doğrulanamadı"
      };
      const rainInvalidLabel = rainInvalidLabels[rainInvalidReason] ||
        "yağış ölçüm dizisi doğrulanamadı";
      setText("climate-precip-ratio",
        today?.precipitation_complete === false
          ? STATION_LABEL + " · " + rainInvalidLabel
          : ratio === null ? "Günlük yağış doğrulaması bekleniyor" :
          fmt(ratio, 0) + "% · aynı takvim gününün rekoru");
    } else {
      setText("climate-record-precip", "Desteklenmiyor");
      setText("climate-record-year", "Bu modelde günlük yağış değişkeni yok");
      setText("climate-today-precip",
        today.precipitation_mm == null ? "— mm" : fmt(today.precipitation_mm) + " mm");
      setText("climate-precip-ratio", "Tarihsel yağış karşılaştırması yok");
    }

    setText("climate-anomaly-label",
      monthLabel + " " + (currentMonthData?.month?.year || "") + " YAĞIŞ ANOMALİSİ");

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
        "Yağış kaydı " + (currentMonthData?.coverage?.precipitation_days ?? 0) +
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
      }
    } else {
      setText("climate-anomaly-value", "—");
      setText("climate-anomaly-detail", "Bu tarih aralığı için yağış normali hesaplanamadı.");
      setText("climate-anomaly-source", meta.label + " · normal hesaplanamadı");
    }
    renderInsights(data, view, supported, !view.past && !selectedDay);
  }

  function renderInsights(data, view, supported, isLive) {
    const api = window.IstanbulHavasiClimateInsights;
    if (!api || !document.getElementById("climate-years")) return;
    try {
      const periodYear = Number(String(data.period_date || "").slice(0, 4));
      const history = (data.same_day_history || []).filter(r => !Number.isFinite(periodYear) || r[0] < periodYear);
      api.render({
        history,
        todayMean: isLive ? asNumber(view.today?.mean_temp_c) : null,
        precipSupported: Boolean(supported.precipitation)
      });
    } catch (error) {
      console.warn("Klimatoloji ek kartları çizilemedi", error);
    }
  }

  function monthlyEndpoint(period = null) {
    const base = STATIONS_API + encodeURIComponent(STATION_KEY);
    if (period) {
      return base + "?year=" + encodeURIComponent(period.year) +
        "&month=" + encodeURIComponent(period.month) + "&v=1&refresh=" + Date.now();
    }
    return base + "?v=1&refresh=" + Date.now();
  }

  function sameMonth(a, b) {
    return (!a && !b) || Boolean(a && b && a.year === b.year && a.month === b.month);
  }

  function updateMonthControls() {
    const previousButton = $("climate-prev-month");
    const currentButton = $("climate-current-month");
    if (previousButton) previousButton.hidden = Boolean(selectedMonth);
    if (currentButton) currentButton.hidden = !selectedMonth;
    const anomaly = root.querySelector(".climate-anomaly");
    if (anomaly) anomaly.hidden = Boolean(selectedMonth || selectedDay);
  }

  async function selectPreviousMonth() {
    if (!currentMonthData?.month || selectedMonth) return;
    const baseYear = Number(currentMonthData.month.year);
    const baseMonth = Number(currentMonthData.month.month);
    if (!Number.isInteger(baseYear) || !Number.isInteger(baseMonth)) return;

    const targetDate = new Date(Date.UTC(baseYear, baseMonth - 2, 1));
    const target = { year: targetDate.getUTCFullYear(), month: targetDate.getUTCMonth() + 1 };
    const requestId = ++selectedMonthRequest;
    const button = $("climate-prev-month");
    if (button) button.disabled = true;
    setText("climate-status", monthName({ month: target.month, year: target.year }) +
      " " + target.year + " · gerçekleşen ölçümler yükleniyor…");
    try {
      const historical = await getJSON(monthlyEndpoint(target));
      if (requestId !== selectedMonthRequest) return;
      selectedMonth = target;
      renderMonth(historical);
    } catch (error) {
      if (requestId !== selectedMonthRequest) return;
      const reason = error?.name === "AbortError" ? "API zaman aşımı" :
        String(error?.message || error);
      setText("climate-status", "Önceki ay verisi alınamadı: " + reason);
      console.warn("Önceki ay MGM özeti alınamadı:", error);
    } finally {
      if (requestId === selectedMonthRequest && button) button.disabled = false;
    }
  }

  function selectCurrentMonth() {
    ++selectedMonthRequest;
    selectedMonth = null;
    if (currentMonthData) renderMonth(currentMonthData);
    updateMonthControls();
    if (cachedLongTermData) renderLongTerm(cachedLongTermData, activeLongTermModel);
  }

  function tsiDate(offsetDays = 0) {
    const base = new Date(Date.now() + 3 * 3600000 + offsetDays * 86400000);
    return base.toISOString().slice(0, 10);
  }

  async function selectPreviousDay() {
    if (selectedDay) return;
    const todayKey = currentMonthData?.today?.date || tsiDate(0);
    const [y, m, d] = todayKey.split("-").map(Number);
    const target = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
    const requestId = ++selectedDayRequest;
    const button = $("climate-prev-day");
    if (button) button.disabled = true;
    setText("climate-status", dayLabel(target) + " · kayıtlı özet yükleniyor…");
    try {
      const sameMonthAsLive = currentMonthData?.month &&
        Number(currentMonthData.month.year) === Number(target.slice(0, 4)) &&
        Number(currentMonthData.month.month) === Number(target.slice(5, 7));
      const monthData = sameMonthAsLive ? currentMonthData : await getJSON(monthlyEndpoint({
        year: Number(target.slice(0, 4)), month: Number(target.slice(5, 7))
      }));
      const row = (monthData.daily || []).find(item => item.date === target);
      if (!row) throw new Error("bu gün için kayıt yok");
      if (requestId !== selectedDayRequest) return;
      selectedDay = { date: target, row };
      await loadModel(activeLongTermModel);
    } catch (error) {
      if (requestId !== selectedDayRequest) return;
      selectedDay = null;
      applyDayLabels();
      setText("climate-status", "Önceki gün verisi alınamadı: " + String(error?.message || error));
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function selectCurrentDay() {
    ++selectedDayRequest;
    selectedDay = null;
    await loadModel(activeLongTermModel);
  }

  async function refreshMonthlyData() {
    if (monthlyRefreshInFlight) return;
    monthlyRefreshInFlight = true;
    try {
      const monthData = await getJSON(monthlyEndpoint());
      currentMonthData = monthData;
      if (selectedDay) {
        if (!selectedMonth) renderMonth(monthData);
        applyDayLabels();
        return;
      }
      if (!selectedMonth) renderMonth(monthData);
      else {
        renderTodayTemperature();
        const formatClock = value => {
          if (!value) return "—";
          const date = new Date(value);
          if (!Number.isFinite(date.getTime())) return "—";
          return new Intl.DateTimeFormat("tr-TR", {
            timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit",
            hourCycle: "h23"
          }).format(date) + " TSİ";
        };
        const lastSampleAt = monthData.today?.last_sample_at_utc ||
          monthData.coverage?.latest_sample_at_utc || null;
        setText("climate-today-updated",
          "Son ölçüm: " + formatClock(lastSampleAt) +
          " · veri kontrolü: " + formatClock(monthData.updated_at_utc));
        if (cachedLongTermData) renderLongTerm(cachedLongTermData, activeLongTermModel);
      }
    } catch (error) {
      // Keep the last valid reading visible, but make stalled refreshes visible.
      const reason = error?.name === "AbortError" ? "API zaman aşımı" :
        String(error?.message || error);
      setText("climate-today-updated",
        "Yenileme başarısız: " + reason + " · son veri korunuyor");
      console.warn("MGM aylık istasyon verisi otomatik yenilenemedi:", error);
    } finally {
      monthlyRefreshInFlight = false;
    }
  }

  async function loadModel(model) {
    const requestId = ++activeRequest;
    sameDayAverageC = null;
    longTermComparisonReady = false;
    root.querySelectorAll(".climate-tab").forEach(tab => {
      const active = tab.dataset.model === model;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });

    clearModelValues();
    setText("climate-status", MODEL_META[model].label + " · Cloudflare verileri yükleniyor…");

    const selectedSnapshot = selectedMonth ? { ...selectedMonth } : null;
    const results = await Promise.allSettled([
      getJSON(API + "?location=" + encodeURIComponent(LOCATION_KEY) +
        "&model=" + encodeURIComponent(model) + "&v=2" +
        (selectedDay ? "&date=" + encodeURIComponent(selectedDay.date) : "")),
      getJSON(monthlyEndpoint())
    ]);
    if (requestId !== activeRequest) return;

    const climateResult = results[0];
    const monthResult = results[1];
    if (monthResult.status === "fulfilled") {
      try {
        currentMonthData = monthResult.value;
        if (selectedSnapshot) {
          const historical = await getJSON(monthlyEndpoint(selectedSnapshot));
          if (requestId !== activeRequest || !sameMonth(selectedMonth, selectedSnapshot)) return;
          renderMonth(historical);
        } else if (!selectedMonth) {
          renderMonth(currentMonthData);
        }
      } catch (error) {
        if (requestId !== activeRequest) return;
        if (selectedSnapshot && !sameMonth(selectedMonth, selectedSnapshot)) return;
        console.error("MGM aylık özet:", error);
        if (selectedSnapshot) {
          selectedMonth = null;
          if (currentMonthData) renderMonth(currentMonthData);
        } else {
          monthlyData = null;
        }
        setText("climate-status", "MGM aylık istasyon verisi alınamadı: " +
          String(error?.message || error));
      }
    } else {
      monthlyData = null;
      currentMonthData = null;
      console.error("MGM aylık istasyon verisi:", monthResult.reason);
      setText("climate-status", "MGM aylık istasyon verisi alınamadı");
    }

    if (climateResult.status !== "fulfilled") {
      console.error("Köy tarihsel klimatoloji:", climateResult.reason);
      setText("climate-long-title", MODEL_META[model].label + " · TARİHSEL VERİ YOK");
      longTermComparisonReady = true;
      renderTodayTemperature();
      return;
    }

    const response = climateResult.value;
    if (!response.ok || !response.data) {
      setText("climate-long-title", MODEL_META[model].label + " · TARİHSEL VERİ YOK");
      setText("climate-status", "Cloudflare D1 · " + MODEL_META[model].label + " verisi bulunamadı");
      longTermComparisonReady = true;
      renderTodayTemperature();
      return;
    }

    try {
      cachedLongTermData = response.data;
      activeLongTermModel = model;
      renderLongTerm(response.data, model);
    } catch (error) {
      console.error("Köy tarihsel klimatoloji:", error);
      setText("climate-long-title", MODEL_META[model].label + " · VERİ DOĞRULAMASI BAŞARISIZ");
      longTermComparisonReady = true;
      renderTodayTemperature();
    }
  }

  root.querySelectorAll(".climate-tab").forEach(tab => {
    tab.addEventListener("click", () => loadModel(tab.dataset.model));
  });
  $("climate-prev-month")?.addEventListener("click", selectPreviousMonth);
  $("climate-current-month")?.addEventListener("click", selectCurrentMonth);
  $("climate-prev-day")?.addEventListener("click", selectPreviousDay);
  $("climate-current-day")?.addEventListener("click", selectCurrentDay);

  loadModel("cerra");
  // Station collection runs every two minutes; keep the card in step with it.
  // Refresh immediately when the user returns to the tab and every two minutes
  // while the page is visible, without clearing the last valid reading.
  const refreshWhenVisible = () => {
    if (document.visibilityState === "visible") refreshMonthlyData();
  };
  // Poll the live D1 aggregate every minute; the station collector writes every two minutes.
  // The 20-second request timeout ensures one stalled request cannot block all future refreshes.
  setInterval(refreshWhenVisible, 60000);
  document.addEventListener("visibilitychange", refreshWhenVisible);
  window.addEventListener("pageshow", refreshWhenVisible);
})();
