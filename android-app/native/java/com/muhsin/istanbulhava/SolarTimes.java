package com.muhsin.istanbulhava;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.TimeZone;

/**
 * Approximate (NOAA "sunrise equation") sunrise/sunset for a given latitude,
 * longitude and local date. Accurate to within a minute or two, which is all
 * a home-screen widget line needs; no network call required.
 */
final class SolarTimes {
    private SolarTimes() {}

    static String sunriseLocal(double lat, double lon, ZoneId zone) { return format(compute(lat, lon, zone, true), zone); }
    static String sunsetLocal(double lat, double lon, ZoneId zone) { return format(compute(lat, lon, zone, false), zone); }

    private static double compute(double lat, double lon, ZoneId zone, boolean rising) {
        ZonedDateTime now = ZonedDateTime.now(zone);
        int dayOfYear = now.getDayOfYear();
        double lngHour = lon / 15.0;
        double t = rising ? dayOfYear + ((6 - lngHour) / 24.0) : dayOfYear + ((18 - lngHour) / 24.0);
        double m = (0.9856 * t) - 3.289;
        double l = m + 1.916 * sinDeg(m) + 0.020 * sinDeg(2 * m) + 282.634;
        l = normalize(l, 360);
        double ra = Math.toDegrees(Math.atan(0.91764 * Math.tan(Math.toRadians(l))));
        ra = normalize(ra, 360);
        double lQuadrant = Math.floor(l / 90.0) * 90.0;
        double raQuadrant = Math.floor(ra / 90.0) * 90.0;
        ra = ra + (lQuadrant - raQuadrant);
        ra /= 15.0;
        double sinDec = 0.39782 * sinDeg(l);
        double cosDec = Math.cos(Math.asin(sinDec));
        double cosH = (cosDeg(90.833) - sinDec * sinDeg(lat)) / (cosDec * cosDeg(lat));
        if (cosH > 1 || cosH < -1) return Double.NaN; // polar day/night; never happens at Istanbul's latitude
        double h = rising ? 360 - Math.toDegrees(Math.acos(cosH)) : Math.toDegrees(Math.acos(cosH));
        h /= 15.0;
        double localMeanTime = h + ra - (0.06571 * t) - 6.622;
        double utcTime = normalize(localMeanTime - lngHour, 24);
        double zoneOffsetHours = TimeZone.getTimeZone(zone).getOffset(now.toInstant().toEpochMilli()) / 3600000.0;
        return normalize(utcTime + zoneOffsetHours, 24);
    }

    private static String format(double hoursDecimal, ZoneId zone) {
        if (Double.isNaN(hoursDecimal)) return "--:--";
        int hours = (int) Math.floor(hoursDecimal);
        int minutes = (int) Math.round((hoursDecimal - hours) * 60);
        if (minutes == 60) { minutes = 0; hours = (hours + 1) % 24; }
        return String.format(java.util.Locale.forLanguageTag("tr-TR"), "%02d:%02d", hours, minutes);
    }

    private static double normalize(double value, double modulus) {
        double result = value % modulus;
        return result < 0 ? result + modulus : result;
    }
    private static double sinDeg(double degrees) { return Math.sin(Math.toRadians(degrees)); }
    private static double cosDeg(double degrees) { return Math.cos(Math.toRadians(degrees)); }
}
