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
 * Builds the data for the big "live observation" home-screen widget: feels-like
 * temperature, a weather icon, the next few rain-bearing GFS periods, and a
 * 5-day min/max temperature strip. This mirrors the homepage's live
 * observation card and "5 günlük özet" briefing box, but kept to simple,
 * bounded lists instead of the site's full narrative generator, since a
 * RemoteViews widget cannot run arbitrary layout/scroll logic.
 */
final class LiveWidgetInsights {
    private static final ZoneId ISTANBUL = ZoneId.of("Europe/Istanbul");
    private static final double RAIN_HOUR_THRESHOLD_MM = 1.0;
    private static final int MAX_RAIN_HOURS = 3;
    private static final int MAX_DAYS = 5;

    private LiveWidgetInsights() {}

    static void update(Context context, JSONObject station, boolean live, JSONArray points,
            double observedRain, double temperature, double humidity, double wind) {
        SharedPreferences prefs = context.getSharedPreferences("istanbul_weather_widget", Context.MODE_PRIVATE);
        SharedPreferences.Editor edit = prefs.edit();

        double feels = live ? feelsLike(station, temperature, humidity, wind) : Double.NaN;
        edit.putString("feels_like", Double.isNaN(feels) ? "--" : format(feels) + "°");

        boolean snowing = live && observedRain >= 0.1 && !Double.isNaN(temperature) && temperature < 2.0;
        boolean raining = live && observedRain >= 0.1 && !snowing;
        boolean rainSoon = !raining && !snowing && rainWithin(points, 6);
        edit.putString("weather_icon", snowing ? "🌨️" : raining ? "🌧️"
                : rainSoon ? "🌦️" : "☁️");

        edit.putString("rain_hours_lines", rainHourLines(points));
        edit.putString("five_day_lines", fiveDayLines(points));
        edit.apply();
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

    private static String rainHourLines(JSONArray points) {
        if (points == null) return "Yakın saatlerde belirgin yağış beklenmiyor.";
        long now = System.currentTimeMillis(), horizon = now + 48L * 3600000L;
        List<String> lines = new ArrayList<>();
        for (int i = 0; i < points.length() && lines.size() < MAX_RAIN_HOURS; i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double amount = point.optDouble("precipitation_6h_mm", Double.NaN);
            if (valid <= now || valid > horizon || !Double.isFinite(amount) || amount < RAIN_HOUR_THRESHOLD_MM) continue;
            lines.add(local(valid) + " · " + format(amount) + " mm");
        }
        return lines.isEmpty() ? "Yakın saatlerde belirgin yağış beklenmiyor." : String.join("\n", lines);
    }

    private static String fiveDayLines(JSONArray points) {
        if (points == null) return "5 günlük sıcaklık tahmini henüz yayımlanmadı.";
        Map<LocalDate, double[]> byDay = new LinkedHashMap<>();
        LocalDate today = LocalDate.now(ISTANBUL);
        for (int i = 0; i < points.length(); i++) {
            JSONObject point = points.optJSONObject(i);
            if (point == null) continue;
            long valid = parse(point.optString("valid_time_utc", ""));
            double temperature = point.optDouble("temperature_2m_c", Double.NaN);
            if (valid <= 0 || !Double.isFinite(temperature)) continue;
            LocalDate day = Instant.ofEpochMilli(valid).atZone(ISTANBUL).toLocalDate();
            if (day.isBefore(today) || day.isAfter(today.plusDays(MAX_DAYS - 1))) continue;
            double[] range = byDay.get(day);
            if (range == null) { range = new double[]{temperature, temperature}; byDay.put(day, range); }
            else { range[0] = Math.min(range[0], temperature); range[1] = Math.max(range[1], temperature); }
        }
        List<String> lines = new ArrayList<>();
        for (Map.Entry<LocalDate, double[]> entry : byDay.entrySet()) {
            if (lines.size() >= MAX_DAYS) break;
            LocalDate day = entry.getKey();
            String label = day.equals(today) ? "Bugün" : dayAbbrev(day.getDayOfWeek());
            lines.add(label + " " + Math.round(entry.getValue()[0]) + "°/" + Math.round(entry.getValue()[1]) + "°");
        }
        return lines.isEmpty() ? "5 günlük sıcaklık tahmini henüz yayımlanmadı." : String.join("   ", lines);
    }

    private static String dayAbbrev(DayOfWeek day) {
        String name = day.getDisplayName(TextStyle.SHORT, Locale.forLanguageTag("tr-TR"));
        return name.isEmpty() ? name : Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }

    private static String format(double value) { return String.format(Locale.forLanguageTag("tr-TR"), "%.1f", value); }
    private static String local(long time) { return new SimpleDateFormat("HH:mm", Locale.forLanguageTag("tr-TR")).format(new Date(time)); }
    private static long parse(String value) {
        if (value == null || value.isEmpty()) return 0L;
        try { return Instant.parse(value).toEpochMilli(); } catch (Exception ignored) { return 0L; }
    }
}
