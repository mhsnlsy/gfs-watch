package com.muhsin.istanbulhavasi.widget

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max

data class DailyForecast(val day: String, val icon: String, val high: String, val low: String)

data class WeatherSnapshot(
    val temperature: String,
    val feelsLike: String,
    val rain: String,
    val wind: String,
    val windDirection: String,
    val humidity: String,
    val station: String,
    val freshness: String,
    val observedAt: String,
    val rainForecast: String,
    val daily: List<DailyForecast>
)

object WeatherRepository {
    private const val SITE_BASE_URL = "https://istanbulunhavasi.com"
    private const val STATIONS_BASE_URL = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
    private const val GFS_BASE_URL = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val READ_TIMEOUT_MS = 12_000
    private val tr = Locale("tr", "TR")
    private val dayFormatter = DateTimeFormatter.ofPattern("EEE", tr)

    fun fetch(): WeatherSnapshot {
        val stationRoot = getJsonWithFallback(
            "$STATIONS_BASE_URL/api/stations/eyupsultan?ts=" + (System.currentTimeMillis() / 30_000L),
            "$SITE_BASE_URL/api/stations/eyupsultan?ts=" + (System.currentTimeMillis() / 30_000L)
        )
        val station = stationRoot.optJSONObject("station")
            ?: throw IllegalStateException("Eyüpsultan istasyon verisi bulunamadı")

        val temperatureValue = number(station, "temperature_2m_c", "temperature_c")
        val windValue = number(station, "wind_speed_10m_kmh", "wind_speed_kmh")
        val rainValue = number(station, "precipitation_1h_mm", "rain_1h_mm")
        val humidityValue = number(station, "humidity_percent")
        val feelsValue = number(station, "feels_like_c")

        val observedAt = station.optString("observed_at_utc").ifBlank { station.optString("fetched_at_utc") }
        val ageMinutes = runCatching {
            max(0.0, (System.currentTimeMillis() - Instant.parse(observedAt).toEpochMilli()) / 60_000.0)
        }.getOrNull()
        val fresh = ageMinutes != null && ageMinutes <= 90.0

        val forecast = runCatching {
            getJsonWithFallback("$GFS_BASE_URL/gfs/f72?ts=" + (System.currentTimeMillis() / 60_000L), "$SITE_BASE_URL/gfs/f72?ts=" + (System.currentTimeMillis() / 60_000L))
        }.getOrNull()
        val rainSummary = forecast?.let { rainWindow(it.optJSONArray("forecast_6_hourly")) }
            ?: "Yağış tahmini şu anda alınamıyor."
        val days = forecast?.let { dailyForecasts(it.optJSONArray("daily_summary")) }.orEmpty()
        val updatedLabel = ageMinutes?.let { if (it < 1) "Az önce" else it.toInt().toString() + " dk önce" }
            ?: "Ölçüm zamanı bilinmiyor"

        return WeatherSnapshot(
            temperature = if (fresh && temperatureValue != null) format(temperatureValue, 1) + "°" else "—°",
            feelsLike = if (fresh && feelsValue != null) format(feelsValue, 1) + "°" else "—°",
            rain = rainValue?.let { format(it, 1) + " mm" } ?: "— mm",
            wind = if (fresh && windValue != null) format(windValue, 1) + " km/sa" else "— km/sa",
            windDirection = if (fresh) station.optString("wind_direction_tr")
                .ifBlank { station.optString("wind_direction_cardinal") }.ifBlank { "Yön —" } else "Yön —",
            humidity = if (fresh && humidityValue != null) "%" + format(humidityValue, 0) else "—%",
            station = station.optString("station_name").ifBlank { "Eyüpsultan" },
            freshness = if (fresh) "CANLI ÖLÇÜM" else "ÖLÇÜM GECİKMİŞ",
            observedAt = updatedLabel + " · MGM 18101",
            rainForecast = rainSummary,
            daily = days
        )
    }

    private fun getJsonWithFallback(primary: String, fallback: String): JSONObject {
        var firstError: Exception? = null
        for (address in listOf(primary, fallback)) {
            try {
                return getJson(address)
            } catch (error: Exception) {
                if (firstError == null) firstError = error
            }
        }
        throw firstError ?: IllegalStateException("Weather API unavailable")
    }

    private fun getJson(address: String): JSONObject {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.requestMethod = "GET"
        connection.connectTimeout = CONNECT_TIMEOUT_MS
        connection.readTimeout = READ_TIMEOUT_MS
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Cache-Control", "no-cache, no-store")
        connection.setRequestProperty("User-Agent", "IstanbulHavasiAndroid/1.0")
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) throw IllegalStateException("API HTTP " + status + ": " + body.take(180))
            return JSONObject(body)
        } finally {
            connection.disconnect()
        }
    }

    private fun number(json: JSONObject, vararg keys: String): Double? {
        for (key in keys) {
            if (!json.has(key) || json.isNull(key)) continue
            val value = json.optDouble(key, Double.NaN)
            if (value.isFinite()) return value
        }
        return null
    }

    private fun dailyForecasts(array: JSONArray?): List<DailyForecast> {
        if (array == null) return emptyList()
        val items = mutableListOf<DailyForecast>()
        for (index in 0 until minOf(5, array.length())) {
            val item = array.optJSONObject(index) ?: continue
            val dateText = item.optString("date_istanbul").ifBlank { item.optString("date") }
            val date = runCatching { LocalDate.parse(dateText) }.getOrNull() ?: continue
            val high = number(item, "temperature_max_c") ?: continue
            val low = number(item, "temperature_min_c") ?: continue
            val rain = number(item, "precipitation_total_mm") ?: 0.0
            val icon = when { rain >= 5.0 -> "🌧"; rain >= 1.0 -> "🌦"; else -> "⛅" }
            items += DailyForecast(
                day = date.format(dayFormatter).replaceFirstChar { it.uppercase(tr) },
                icon = icon,
                high = format(high, 0) + "°",
                low = format(low, 0) + "°"
            )
        }
        return items
    }

    private data class RainInterval(val start: Long, val end: Long, val amount: Double)

    private fun rainWindow(array: JSONArray?): String {
        if (array == null || array.length() < 2) return "Yağış zamanı hesaplanamıyor."
        val points = mutableListOf<Pair<Long, Double>>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            if (item.optInt("forecast_hour", 0) <= 0) continue
            val amount = number(item, "precipitation_6h_mm") ?: continue
            val stamp = runCatching { Instant.parse(item.optString("valid_time_utc")).toEpochMilli() }.getOrNull()
                ?: continue
            points += stamp to amount
        }
        points.sortBy { it.first }
        if (points.size < 2) return "Yağış zamanı hesaplanamıyor."

        val gaps = points.zipWithNext { a, b -> (b.first - a.first) / 3_600_000.0 }
            .filter { it > 0.0 && it <= 12.0 }.sorted()
        val stepHours = gaps.getOrNull(gaps.size / 2) ?: 6.0
        val stepMillis = (stepHours * 3_600_000.0).toLong()
        val tableClockNow = System.currentTimeMillis() + 3 * 3_600_000L
        val wet = points.map { (end, amount) -> RainInterval(end - stepMillis, end, amount) }
            .filter { it.amount >= 0.2 && it.end > tableClockNow - stepMillis }
            .sortedBy { it.start }
        if (wet.isEmpty()) return "Önümüzdeki 72 saatte belirgin yağış görünmüyor."

        val active = wet.filter { it.start <= tableClockNow && it.end > tableClockNow }
        if (active.isNotEmpty()) {
            var dryAt = active.maxOf { it.end }
            var extended = true
            while (extended) {
                extended = false
                wet.forEach { interval ->
                    if (interval.start <= dryAt && interval.end > dryAt) {
                        dryAt = interval.end
                        extended = true
                    }
                }
            }
            val resume = wet.firstOrNull { it.start > dryAt }
            val endLabel = clock(dryAt)
            return if (resume != null) "Yağış sürüyor · $endLabel civarı ara. Yeniden: " + clock(resume.start)
            else "Yağış sürüyor · $endLabel civarında sona ermesi bekleniyor."
        }

        val first = wet.firstOrNull { it.start > tableClockNow } ?: wet.first()
        var end = first.end
        var amount = first.amount
        wet.filter { it.start > tableClockNow && it.start > first.start }.forEach { interval ->
            if (interval.start <= end + stepMillis / 2) {
                end = max(end, interval.end)
                amount += interval.amount
            }
        }
        val datePrefix = runCatching {
            val startDate = Instant.ofEpochMilli(first.start).atZone(ZoneOffset.UTC).toLocalDate()
            val today = Instant.ofEpochMilli(tableClockNow).atZone(ZoneOffset.UTC).toLocalDate()
            when (startDate) {
                today -> "Bugün"
                today.plusDays(1) -> "Yarın"
                else -> startDate.format(DateTimeFormatter.ofPattern("d MMM", tr))
            }
        }.getOrDefault("")
        return datePrefix + " " + clock(first.start) + "–" + clock(end) + " · " + format(amount, 1) + " mm"
    }

    private fun clock(epochMillis: Long): String =
        Instant.ofEpochMilli(epochMillis).atZone(ZoneOffset.UTC)
            .format(DateTimeFormatter.ofPattern("HH:mm", tr))

    private fun format(value: Double, digits: Int): String =
        String.format(tr, "%." + digits + "f", value).replace('.', ',')
}
