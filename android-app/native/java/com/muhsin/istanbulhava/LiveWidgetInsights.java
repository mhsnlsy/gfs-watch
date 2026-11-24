package com.muhsin.istanbulhava;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.TextStyle;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Builds everything the big "live observation" home-screen widget shows
 * beyond the raw station/forecast numbers WeatherData already stores:
 * feels-like plus its 24h range, a weather icon, the Şişli and "24 saat
 * önce" comparison pills, sunrise/sunset, a one-line sky/wind summary, a
 * per-day rain-hours list, and a short 5-day temperature narrative — all
 * mirroring the homepage's "Gerçek istasyon gözlemi" card and "5 günlük
 * özet" briefing box, kept to bounded text a RemoteViews widget can show
 * (no charts: RemoteViews cannot run the site's live SVG/canvas code).
 */
final class LiveWidgetInsights {
    private static final ZoneId ISTANBUL = ZoneId.of("Europe/Istanbul");
    private static final double EYUPSULTAN_LAT = 41.090884;
    private static final double EYUPSULTAN_LON = 28.943407;
    private static final double RAIN_HOUR_THRESHOLD_MM = 0.3;
    private static final int MAX_RAIN_DAYS = 5;
    private static final int MAX_TREND_DAYS = 5;

    private LiveWidgetInsights() {}

    static void update(Context context, JSONObject station, boolean live, JSONArray points,
            double observedRain, double temperature, double humidity, double wind,
            JSONObject sisliStation, JSONObject history24h, String windDirectionTr, double dewPoint) {
        SharedPreferences prefs = context.getSharedPreferences("istanbul_weather_widget", Context.MODE_PRIVATE);
        SharedPreferences.Editor edit = prefs.edit();

        double feels = live ? feelsLike(station, temperature, humidity, wind) : Double.NaN;
        edit.putString("feels_like", Double.isNaN(feels) ? "--" : format(feels) + "°");
        edit.putString("feels_like_range", feelsRange(history24h));
        edit.putString("dew_point_live", Double.isFinite(dewPoint) ? format(dewPoint) + "°" : "--");

        boolean raining = live && observedRain >= 0.1;
        boolean snowing = raining && !Double.isNaN(temperature) && temperature < 2.0;
        boolean rainSoon = !raining && rainWithin(points, 6);
        edit.putString("weather_icon", snowing ? "🌨️" : raining ? "🌧️"
                : rainSoon ? "🌦️" : "☁️");
        String rainWord = snowing ? "Kar yağıyor" : raining ? "Yağış var" : "Yağış yok";
        String windWord = windDirectionTr == null || windDirectionTr.isEmpty() ? "" : windDirectionTr + " hâkim";
        edit.putString("sky_status", windWord.isEmpty() ? rainWord : rainWord + " · " + windWord);

        edit.putString("compare_sisli", compareStations(live ? station : null, sisliStation, "Şişli"));
        edit.putString("compare_24h", compare24h(live ? station : null, temperature, history24h));

        edit.putString("sunrise", SolarTimes.sunriseLocal(EYUPSULTAN_LAT, EYUPSULTAN_LON, ISTANBUL));
        edit.putString("sunset", SolarTimes.sunsetLocal(EYUPSULTAN_LAT, EYUPSULTAN_LON, ISTANBUL));

        edit.putString("rain_hours_lines", rainDayLines(points));
        edit.putString("five_day_lines", fiveDayNarrative(points, temperature));
        edit.apply();
    }

    private static String feelsRange(JSONObject history24h) {
        if (history24h == null) return "";
        double min = history24h.optDouble("feels_like_24h_min_c", Double.NaN);
        double max = history24h.optDouble("feels_like_24h_max_c", Double.NaN);
        if (!Double.isFinite(min) || !Double.isFinite(max)) return "";
        return "min " + Math.round(min) + "° maks " + Math.round(max) + "°";
    }

    private static String compareStations(JSONObject here, JSONObject other, String otherName) {
        if (here == null || other == null) return "";
        double hereTemp = here.optDouble("temperature_2m_c", Double.NaN);
        double otherTemp = other.optDouble("temperature_2m_c", Double.NaN);
        long hereAt = parse(here.optString("observed_at_utc", ""));
        long otherAt = parse(other.optString("observed_at_utc", ""));
        if (!Double.isFinite(hereTemp) || !Double.isFinite(otherTemp) || hereAt <= 0 || otherAt <= 0) return "";
        if (Math.abs(hereAt - otherAt) > 30 * 60000L) return "";
        double delta = hereTemp - otherTemp;
        double gap = Math.abs(delta);
        if (gap < 0.15) return otherName + " ile aynı";
        return otherName + "'den " + format(gap) + "° daha " + (delta > 0 ? "sıcak" : "soğuk");
    }

    private static String compare24h(JSONObject here, double currentTemperature, JSONObject history24h) {
        if (here == null || !Double.isFinite(currentTemperature) || history24h == null) return "";
        JSONArray samples = history24h.optJSONArray("samples");
        if (samples == null) return "";
        long target = System.currentTimeMillis() - 86400000L;
        double best = Double.NaN;
        long bestDiff = Long.MAX_VALUE;
        for (int i = 0; i < samples.length(); i++) {
            JSONObject sample = samples.optJSONObject(i);
            if (sample == null) continue;
            long at = parse(sample.optString("observed_at_utc", ""));
            double sampleTemperature = sample.optDouble("temperature_c", Double.NaN);
            if (at <= 0 || !Double.isFinite(sampleTemperature)) continue;
            long diff = Math.abs(at - target);
            if (diff < bestDiff && diff < 3 * 3600000L) { bestDiff = diff; best = sampleTemperature; }
        }
        if (!Double.isFinite(best)) return "";
        double delta = currentTemperature - best;
        double gap = Math.abs(delta);
        if (gap < 0.05) return "Son 24 saatle aynı";
        return "Son 24 saatten " + format(gap) + "° " + (delta > 0 ? "daha sıcak" : "daha soğuk");
    }

    private static double feelsLike(JSONObject station, double temperature, double humidity, double wind) {
        double stated = station == null ? Double.NaN : station.optDouble("feels_like_c", Double.NaN);
        if (Double.isFinite(stated)) return stated;
        if (!Double.isFinite(temperature) || !Double.isFinite(humidity)) return Double.NaN;
        double t = temperature, h = humidity;
        if (t >= 20) {
            return -8.784 + 1.611 * t + 2.338 * h - 0.146 * t * h - 0.0123 * t * t - 0.0164 * h * h
                    + 0.00221 * t * t * h + 0.000725 * t * h * h - 0.00000358 * t * t * h * h;
        }
        if (t <= 10 && Double.isFinite(wind)) {
            if (wind <= 4.8) return t;
            return 13.12 + 0.6215 * t - 11.37 * Math.pow(wind, 0.16) + 0.3965 * t * Math.pow(wind, 0.16);
        }
        return t;
    }

    private static boolean rainWithin(JSONArray points, int hours) {
        if (points == null) return false;
        long now = System.currentTimeMillis(), horizon = now + hours * 3600000L;
        for (int i = 0; i < points.length(); i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double amount = point.optDouble("precipitation_6h_mm", Double.NaN);
            if (valid > now && valid <= horizon && Double.isFinite(amount) && amount >= RAIN_HOUR_THRESHOLD_MM) return true;
        }
        return false;
    }

    /** One line per upcoming day: a rain window ("Salı 12:00-15:00 · 0,3 mm") or "Çarşamba yağış yok". */
    private static String rainDayLines(JSONArray points) {
        if (points == null) return "Yağış tahmini bekleniyor.";
        ZonedRange[] ranges = new ZonedRange[MAX_RAIN_DAYS];
        LocalDate today = LocalDate.now(ISTANBUL);
        LocalDate[] days = new LocalDate[MAX_RAIN_DAYS];
        for (int d = 0; d < MAX_RAIN_DAYS; d++) days[d] = today.plusDays(d);
        for (int i = 0; i < points.length(); i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double amount = point.optDouble("precipitation_6h_mm", Double.NaN);
            if (valid <= 0 || !Double.isFinite(amount) || amount < RAIN_HOUR_THRESHOLD_MM) continue;
            LocalDate day = Instant.ofEpochMilli(valid).atZone(ISTANBUL).toLocalDate();
            for (int d = 0; d < MAX_RAIN_DAYS; d++) {
                if (!days[d].equals(day)) continue;
                long periodStart = valid - 6L * 3600000L;
                if (ranges[d] == null) ranges[d] = new ZonedRange(periodStart, valid, amount);
                else ranges[d].extend(periodStart, valid, amount);
            }
        }
        List<String> lines = new ArrayList<>();
        for (int d = 0; d < MAX_RAIN_DAYS; d++) {
            String label = d == 0 ? "Bugün" : dayAbbrev(days[d].getDayOfWeek());
            if (ranges[d] == null) { lines.add(label + " · yağış yok"); continue; }
            lines.add(label + " · " + hhmm(ranges[d].start) + "–" + hhmm(ranges[d].end)
                    + " · " + format(ranges[d].totalMm) + " mm");
        }
        return String.join("\n", lines);
    }

    private static final class ZonedRange {
        long start, end; double totalMm;
        ZonedRange(long start, long end, double mm) { this.start = start; this.end = end; this.totalMm = mm; }
        void extend(long periodStart, long periodEnd, double mm) {
            start = Math.min(start, periodStart);
            end = Math.max(end, periodEnd);
            totalMm += mm;
        }
    }

    /** A short natural-language 5-day outlook: warming/cooling trend, a lodos day if one stands out, current temp. */
    private static String fiveDayNarrative(JSONArray points, double currentTemperature) {
        if (points == null) return "5 günlük sıcaklık tahmini henüz yayımlanmadı.";
        LocalDate today = LocalDate.now(ISTANBUL);
        Map<LocalDate, double[]> byDay = new LinkedHashMap<>(); // {sum, count}
        for (int i = 0; i < points.length(); i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double temperature = point.optDouble("temperature_2m_c", Double.NaN);
            if (valid <= 0 || !Double.isFinite(temperature)) continue;
            LocalDate day = Instant.ofEpochMilli(valid).atZone(ISTANBUL).toLocalDate();
            if (day.isBefore(today) || day.isAfter(today.plusDays(MAX_TREND_DAYS - 1))) continue;
            double[] bucket = byDay.get(day);
            if (bucket == null) { bucket = new double[]{0, 0}; byDay.put(day, bucket); }
            bucket[0] += temperature; bucket[1] += 1;
        }
        if (byDay.size() < 2) return "5 günlük sıcaklık tahmini henüz yayımlanmadı.";
        List<Map.Entry<LocalDate, double[]>> entries = new ArrayList<>(byDay.entrySet());
        double first = entries.get(0).getValue()[0] / entries.get(0).getValue()[1];
        double last = entries.get(entries.size() - 1).getValue()[0] / entries.get(entries.size() - 1).getValue()[1];
        double dailyChange = (last - first) / Math.max(1, entries.size() - 1);
        String lodosDay = findLodosDay(points, today);
        StringBuilder text = new StringBuilder();
        if (Math.abs(dailyChange) < 0.3) {
            text.append("Önümüzdeki günlerde sıcaklıklar belirgin değişmeden benzer seyrediyor.");
        } else {
            String verb = dailyChange > 0 ? "ısınma" : "soğuma";
            text.append("Belirgin ").append(verb).append(" sürüyor; günlük ortalama yaklaşık ")
                    .append(format(Math.abs(dailyChange))).append("°C ")
                    .append(dailyChange > 0 ? "yükseliyor" : "düşüyor").append(".");
        }
        if (lodosDay != null) text.append(" ").append(lodosDay).append(" günü Lodos geliyor.");
        if (Double.isFinite(currentTemperature)) text.append(" Eyüpsultan şu an ").append(format(currentTemperature)).append("°C.");
        return text.toString();
    }

    private static String findLodosDay(JSONArray points, LocalDate today) {
        LocalDate bestDay = null; double bestSpeed = 24; // km/h threshold for a notable lodos
        for (int i = 0; i < points.length(); i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double speed = point.optDouble("wind_speed_10m_kmh", Double.NaN);
            double dir = point.optDouble("wind_direction_10m_deg", Double.NaN);
            if (valid <= 0 || !Double.isFinite(speed) || !Double.isFinite(dir)) continue;
            if (dir < 202.5 || dir > 247.5) continue; // southwesterly = lodos
            LocalDate day = Instant.ofEpochMilli(valid).atZone(ISTANBUL).toLocalDate();
            if (day.isBefore(today) || day.isAfter(today.plusDays(MAX_TREND_DAYS - 1))) continue;
            if (speed > bestSpeed) { bestSpeed = speed; bestDay = day; }
        }
        return bestDay == null ? null : (bestDay.equals(today) ? "Bugün" : dayAbbrev(bestDay.getDayOfWeek()));
    }

    private static String dayAbbrev(DayOfWeek day) {
        String name = day.getDisplayName(TextStyle.FULL, Locale.forLanguageTag("tr-TR"));
        return name.isEmpty() ? name : Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }

    private static String format(double value) { return String.format(Locale.forLanguageTag("tr-TR"), "%.1f", value); }
    private static String hhmm(long time) { return new SimpleDateFormat("HH:mm", Locale.forLanguageTag("tr-TR")).format(new Date(time)); }
    private static long parse(String value) {
        if (value == null || value.isEmpty()) return 0L;
        try { return Instant.parse(value).toEpochMilli(); } catch (Exception ignored) { return 0L; }
    }
}
