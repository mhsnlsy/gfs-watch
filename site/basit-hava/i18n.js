// Basit Hava dil desteği (Türkçe / İngilizce). Dil: ?lang=en|tr → localStorage → Türkçe.
(function (root) {
  "use strict";
  const FOOTER_TR = 'Anlık sıcaklık, hissedilen, günün en yüksek/en düşüğü, rüzgâr, nem, basınç, ıslak termometre ve son 1 saat yağışı: MGM Eyüpsultan istasyonu ölçümü. Yağış türü (kar / karla karışık / yağmur) ıslak termometre kuralıyla belirlenir.<br>' +
    'Tahmin sıcaklığı, gökyüzü ve rüzgâr: ECMWF AIFS (6 saatlik model, saatlik değerler ara hesaptır). Yağış: ECMWF IFS saatlik.<br>' +
    'Veri: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0). Anlık değerler dışındakiler model tahminidir.';
  const FOOTER_EN = 'Current temperature, feels-like, today\'s high/low, wind, humidity, pressure, wet-bulb and rain in the last hour: measured at the MGM Eyüpsultan station. Precipitation type (snow / sleet / rain) is decided by the wet-bulb rule.<br>' +
    'Forecast temperature, sky and wind: ECMWF AIFS (6-hourly model, hourly values are interpolated). Rain: ECMWF IFS hourly.<br>' +
    'Data: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0). Apart from the live readings, everything is a model forecast.';

  const PACKS = {
    tr: {
      locale: "tr-TR", decimal: ",", kmh: "km/sa", htmlLang: "tr",
      title: "Basit Hava Durumu — İstanbul Havası",
      description: "Güzeltepe için basit hava durumu: ECMWF AIFS tahmini ve ECMWF saatlik yağış.",
      home: "İstanbul Havası", loading: "Yükleniyor…", backNow: "Şimdiye dön", hourlyRain: "Saatlik yağış",
      hoursAria: "Saatlik tahmin, yana kaydırın", tripAria: "Gezi uygunluğu", langLink: "EN", langTitle: "English",
      footer: FOOTER_TR,
      rainLight: "Hafif yağmurlu", rain: "Yağmurlu", rainHeavy: "Kuvvetli yağmur", mixedLight: "Hafif karla karışık yağmur", mixed: "Karla karışık yağmur",
      snowLight: "Hafif kar yağışlı", snow: "Kar yağışlı", overcast: "Kapalı", mostlyCloudy: "Çok bulutlu", partly: "Parçalı bulutlu", sunny: "Güneşli", clear: "Açık",
      kinds: { clear: "Açık", partly: "Parçalı bulutlu", cloudy: "Bulutlu", rain: "Yağmurlu", mixed: "Karla karışık yağmur", snow: "Kar yağışlı" },
      now: "Şimdi", whenNoStation: "Şimdi · model tahmini (istasyon verisi yok)",
      whenStation: c => "MGM Eyüpsultan · " + c + " ölçümü", feels: v => "Hissedilen " + v, forecastSuffix: " · tahmin",
      none24: "Önümüzdeki 24 saatte yağış beklenmiyor.",
      words: { snow: "Kar", mixed: "Karla karışık yağmur", rain: "Yağmur" },
      startsAt: (w, today, c) => w + " " + (today ? "bugün " : "yarın ") + c + " civarında başlayabilir.",
      allDay: w => w + " 24 saat boyunca aralıksız görünüyor.", until: (w, c) => w + " " + c + " civarına kadar sürebilir.",
      lead: (sentence, low) => sentence + " En düşük " + low + ".",
      umbrellaYes: "☔ Şemsiyeni al", umbrellaNo: "🌂 Şemsiye gerekmeyebilir", umbrellaText: v => "Önümüzdeki 24 saatte toplam " + v + " mm yağış.",
      sunnyTitle: "☀️ Sıradaki güneşli gün", sunnyYes: (d, date, from, to) => d + " " + date + " günü " + from + "–" + to + " arasında güneş yüzünü gösterebilir.", sunnyNo: "Tahmin süresinde belirgin güneşli gün görünmüyor.",
      tomorrowTitle: "🌡️ Yarın", noData: "Veri yok.", sameMax: "En yüksek sıcaklık bugünküyle aynı.",
      diffText: (v, warmer) => "Bugünden " + v + "° daha " + (warmer ? "sıcak." : "serin."),
      windTitle: "🌬️ Rüzgâr", windText: (d, c, direction, s) => "24 saatte en güçlü rüzgâr " + d + " " + c + ": " + (direction ? direction + " yönünden " : "yönü belirlenemeyen ") + s + " km/sa.",
      thead: ["Saat", "Sıcaklık", "Yağış mm", "Rüzgâr km/sa"], day: "Gündüz: ", night: "Gece: ",
      yesterday: "Dün", today: "Bugün", tomorrow: "Yarın", todayLower: "bugün",
      sunrise: "Gün doğumu", sunset: "Gün batımı",
      wetBulb: "Islak termometre", humidity: "Nem", humidityValue: n => "%" + n, wind: "Rüzgâr", pressure: "Basınç", rainLastHour: "Son 1 saat yağış", rainLabel: "Yağış",
      winds: ["Yıldız", "Poyraz", "Gündoğusu", "Keşişleme", "Kıble", "Lodos", "Günbatısı", "Karayel"],
      updated: "Son güncelleme: ", noUpdate: "Güncellenemedi; son alınan tahmin gösteriliyor.",
      failed: m => "Tahmin alınamadı (" + m + "). Birazdan yeniden denenecek.", noDataShort: "Veri yok",
      tripTitle: "Gezi uygunluğu",
      tripBest: (day, a, b, v, label) => "En iyi zaman: " + day + " " + a + "–" + b + " · " + v + "/100 " + label,
      tripNone: "Önümüzdeki 48 saatte gezi için uygun bir gündüz penceresi görünmüyor.", tripNoWindow: "Önümüzdeki 48 saatte tam gündüz penceresi yok.",
      tripNote: "Yağış, hissedilen sıcaklık, rüzgâr ve bulutla hesaplanır (08–20 arası). Görüş mesafesi dahil değil.",
      tripLabels: { great: "Çok uygun", good: "Uygun", ok: "İdare eder", poor: "Pek uygun değil" },
      tripReasons: { rain: "yağış", cold: "soğuk", heat: "sıcak", wind: "rüzgâr", cloud: "bulut" },
    },
    en: {
      locale: "en-GB", decimal: ".", kmh: "km/h", htmlLang: "en",
      title: "Simple Weather — Istanbul Weather",
      description: "Simple weather for Güzeltepe, Istanbul: ECMWF AIFS forecast and hourly ECMWF rain.",
      home: "Istanbul Weather", loading: "Loading…", backNow: "Back to now", hourlyRain: "Hourly rain",
      hoursAria: "Hourly forecast, swipe sideways", tripAria: "Outing score", langLink: "TR", langTitle: "Türkçe",
      footer: FOOTER_EN,
      rainLight: "Light rain", rain: "Rain", rainHeavy: "Heavy rain", mixedLight: "Light sleet", mixed: "Sleet",
      snowLight: "Light snow", snow: "Snow", overcast: "Overcast", mostlyCloudy: "Mostly cloudy", partly: "Partly cloudy", sunny: "Sunny", clear: "Clear",
      kinds: { clear: "Clear", partly: "Partly cloudy", cloudy: "Cloudy", rain: "Rainy", mixed: "Sleet", snow: "Snowy" },
      now: "Now", whenNoStation: "Now · model forecast (no station data)",
      whenStation: c => "MGM Eyüpsultan · measured at " + c, feels: v => "Feels like " + v, forecastSuffix: " · forecast",
      none24: "No precipitation expected in the next 24 hours.",
      words: { snow: "Snow", mixed: "Sleet", rain: "Rain" },
      startsAt: (w, today, c) => w + " may start around " + c + (today ? " today." : " tomorrow."),
      allDay: w => w + " looks continuous for the next 24 hours.", until: (w, c) => w + " may last until about " + c + ".",
      lead: (sentence, low) => sentence + " Low of " + low + ".",
      umbrellaYes: "☔ Take an umbrella", umbrellaNo: "🌂 You may not need an umbrella", umbrellaText: v => v + " mm of rain expected in the next 24 hours.",
      sunnyTitle: "☀️ Next sunny day", sunnyYes: (d, date, from, to) => "A sunny spell is possible on " + d + ", " + date + " between " + from + " and " + to + ".", sunnyNo: "No clearly sunny day in the forecast range.",
      tomorrowTitle: "🌡️ Tomorrow", noData: "No data.", sameMax: "The high is the same as today.",
      diffText: (v, warmer) => v + "° " + (warmer ? "warmer" : "cooler") + " than today.",
      windTitle: "🌬️ Wind", windText: (d, c, direction, s) => "Strongest wind in the next 24 hours: " + d + " " + c + (direction ? ", from " + direction : ", direction unavailable") + ", " + s + " km/h.",
      thead: ["Time", "Temp", "Rain mm", "Wind km/h"], day: "Day: ", night: "Night: ",
      yesterday: "Yesterday", today: "Today", tomorrow: "Tomorrow", todayLower: "today",
      sunrise: "Sunrise", sunset: "Sunset",
      wetBulb: "Wet-bulb", humidity: "Humidity", humidityValue: n => n + "%", wind: "Wind", pressure: "Pressure", rainLastHour: "Rain, last hour", rainLabel: "Rain",
      winds: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
      updated: "Last updated: ", noUpdate: "Could not update; showing the last forecast received.",
      failed: m => "Forecast unavailable (" + m + "). Retrying shortly.", noDataShort: "No data",
      tripTitle: "Outing score",
      tripBest: (day, a, b, v, label) => "Best time: " + day + " " + a + "–" + b + " · " + v + "/100 " + label,
      tripNone: "No good daytime window for sightseeing in the next 48 hours.", tripNoWindow: "No full daytime window in the next 48 hours.",
      tripNote: "Based on rain, feels-like temperature, wind and cloud (08:00–20:00). Visibility is not included.",
      tripLabels: { great: "Excellent", good: "Good", ok: "Fair", poor: "Poor" },
      tripReasons: { rain: "rain", cold: "cold", heat: "heat", wind: "wind", cloud: "cloud" },
    },
  };

  function pick(search, stored) {
    const wanted = /[?&]lang=(en|tr)\b/i.exec(search || "");
    if (wanted) return wanted[1].toLowerCase();
    return stored === "en" ? "en" : "tr";
  }

  function detect() {
    let stored = null;
    try { stored = root.localStorage.getItem("basit-lang"); } catch (_) { /* depolama kapalı olabilir */ }
    const lang = pick(root.location && root.location.search, stored);
    try { if (/[?&]lang=/i.test(root.location.search)) root.localStorage.setItem("basit-lang", lang); } catch (_) { /* yoksay */ }
    return lang;
  }

  const lang = typeof document === "undefined" ? "tr" : detect();
  const pack = PACKS[lang];
  const other = lang === "en" ? "tr" : "en";

  root.BasitI18n = Object.freeze({ lang, pack, packs: PACKS, pick });

  if (typeof document !== "undefined") {
    const apply = () => {
      document.documentElement.lang = pack.htmlLang;
      document.title = pack.title;
      const meta = document.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute("content", pack.description);
      document.querySelectorAll("[data-i18n]").forEach(node => { node.textContent = pack[node.dataset.i18n]; });
      document.querySelectorAll("[data-i18n-aria]").forEach(node => node.setAttribute("aria-label", pack[node.dataset.i18nAria]));
      const footer = document.getElementById("footer-text");
      if (footer) footer.innerHTML = pack.footer;
      const link = document.getElementById("lang");
      if (link) { link.textContent = pack.langLink; link.title = pack.langTitle; link.href = "?lang=" + other; link.hreflang = other; }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply); else apply();
  }
})(typeof window !== "undefined" ? window : globalThis);
