package com.muhsin.istanbulhavasi.widget

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max

data class HistorySample(
    val timeMillis: Long,
    val temperatureC: Double?,
    val rain1hMm: Double?,
    val feelsLikeC: Double?
)

data class DailyForecast(
    val date: LocalDate,
    val label: String,
    val icon: String,
    val high: String,
    val low: String,
    val rainMm: Double?
)

data class ForecastPoint(
    val timeMillis: Long,
    val leadHour: Int,
    val temperatureC: Double?,
    val precipitationMm: Double?,
    val windKmh: Double?,
    val windDirectionDeg: Double?
)

data class ForecastRun(
    val label: String,
    val runTimeMillis: Long,
    val points: List<ForecastPoint>
)

data class WeatherSnapshot(
    val temperature: String,
    val feelsLike: String,
    val rain: String,
    val wind: String,
    val windDirection: String,
    val humidity: String,
    val dewPoint: String,
    val pressure: String,
    val stationName: String,
    val freshness: String,
    val observedAt: String,
    val ageMinutes: Double?,
    val temperature24hDelta: Double?,
    val temperatureCompare: String,
    val rainForecastLines: List<String>,
    val temperatureNarrative: String,
    val daily: List<DailyForecast>,
    val history: List<HistorySample>,
    val forecastRuns: List<ForecastRun>
)

object WeatherRepository {
    private const val SITE_BASE_URL = "https://istanbulunhavasi.com"
    private const val STATIONS_BASE_URL = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
    private const val GFS_BASE_URL = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
    private const val CONNECT_TIMEOUT_MS = 4_500
    private const val READ_TIMEOUT_MS = 7_000
    private val tr = Locale("tr", "TR")
    private val istanbul = ZoneId.of("Europe/Istanbul")
    private val stampFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm", tr)
    private val dayFormatter = DateTimeFormatter.ofPattern("EEE", tr)

    suspend fun fetch(): WeatherSnapshot = withContext(Dispatchers.IO) {
        coroutineScope {
            val cacheKey = System.currentTimeMillis() / 15_000L
            val stationTask = async {
                getJsonWithFallback(
                    "$STATIONS_BASE_URL/api/stations/eyupsultan?t=$cacheKey",
                    "$SITE_BASE_URL/api/stations/eyupsultan?t=$cacheKey"
                ).optJSONObject("station")
                    ?: throw IllegalStateException("MGM Eyüpsultan istasyon verisi bulunamadı")
            }
            val sisliTask = async {
                runCatching {
                    getJsonWithFallback(
                        "$STATIONS_BASE_URL/api/stations/sisli?t=$cacheKey",
                        "$SITE_BASE_URL/api/stations/sisli?t=$cacheKey"
                    ).optJSONObject("station")
                }.getOrNull()
            }
            val historyTask = async {
                runCatching {
                    getJsonWithFallback(
                        "$STATIONS_BASE_URL/api/history/eyupsultan?hours=72&t=$cacheKey",
                        "$SITE_BASE_URL/api/history/eyupsultan?hours=72&t=$cacheKey"
                    ).optJSONArray("samples")
                }.getOrNull()
            }
            val forecastTask = async {
                runCatching {
                    getJsonWithFallback(
                        "$GFS_BASE_URL/gfs/latest?t=$cacheKey",
                        "$SITE_BASE_URL/gfs/latest?t=$cacheKey"
                    )
                }.recoverCatching {
                    getJsonWithFallback(
                        "$GFS_BASE_URL/gfs/f72?t=$cacheKey",
                        "$SITE_BASE_URL/gfs/f72?t=$cacheKey"
                    )
                }.getOrNull()
            }

            buildSnapshot(
                stationTask.await(),
                sisliTask.await(),
                parseHistory(historyTask.await()),
                forecastTask.await()
            )
        }
    }

    private fun buildSnapshot(
        station: JSONObject,
        sisli: JSONObject?,
        history: List<HistorySample>,
        forecast: JSONObject?
    ): WeatherSnapshot {
        val temp = number(station, "temperature_2m_c", "temperature_c")
        val humidity = number(station, "humidity_percent")
        val wind = number(station, "wind_speed_10m_kmh", "wind_speed_kmh")
        val rain = number(station, "precipitation_1h_mm", "rain_1h_mm")
        val feels = number(station, "feels_like_c")
        val pressure = number(station, "actual_station_pressure_hpa", "pressure_hpa", "station_pressure_hpa")
        val dew = number(station, "dew_point_c")
        val windDir = station.optString("wind_direction_tr")
            .ifBlank { turkishWind(station.optString("wind_direction_cardinal")) }
        val observedRaw = station.optString("observed_at_utc")
            .ifBlank { station.optString("fetched_at_utc") }
        val observedMillis = parseInstant(observedRaw)
        val ageMinutes = observedMillis?.let {
            max(0.0, (System.currentTimeMillis() - it) / 60_000.0)
        }
        val fresh = ageMinutes != null && ageMinutes <= 20.0 && !station.optBoolean("is_stale", false)
        val sisliTemp = sisli?.let { number(it, "temperature_2m_c", "temperature_c") }
        val comparison = if (temp != null && sisliTemp != null) {
            val delta = temp - sisliTemp
            when {
                abs(delta) < 0.15 -> "Şişli ile aynı sıcaklık"
                delta > 0 -> "Şişli'den ${format(abs(delta), 1)}° daha sıcak"
                else -> "Şişli'den ${format(abs(delta), 1)}° daha soğuk"
            }
        } else ""

        val forecastPoints = parseForecastPoints(forecast?.optJSONArray("forecast_6_hourly"))
        val daily = parseDaily(forecast?.optJSONArray("daily_summary"))
        val runs = parseForecastRuns(forecast)
        val rainLines = buildRainLines(forecastPoints)
        val temperatureNarrative = buildTemperatureNarrative(temp, forecastPoints, daily)

        val delta24h = temp?.let { current ->
            val target = System.currentTimeMillis() - 24 * 60 * 60_000L
            history.filter { it.temperatureC != null }
                .minByOrNull { abs(it.timeMillis - target) }
                ?.takeIf { abs(it.timeMillis - target) <= 3 * 60 * 60_000L }
                ?.temperatureC
                ?.let { current - it }
        }

        val observedLabel = observedMillis?.let {
            val date = Instant.ofEpochMilli(it).atZone(istanbul).format(stampFormatter)
            val age = ageMinutes?.let { minutes ->
                when {
                    minutes < 1 -> "az önce"
                    minutes < 60 -> "${minutes.toInt()} dk önce"
                    else -> "${(minutes / 60.0).toInt()} sa önce"
                }
            } ?: "zaman bilinmiyor"
            "Son ölçüm · $date TSİ · $age · MGM 18101"
        } ?: "MGM 18101 · ölçüm zamanı bilinmiyor"

        return WeatherSnapshot(
            temperature = if (fresh && temp != null) format(temp, 1) + "°" else "—°",
            feelsLike = if (fresh && feels != null) format(feels, 1) + "°" else "—°",
            rain = rain?.let { format(it, 1) + " mm" } ?: "— mm",
            wind = if (fresh && wind != null) format(wind, 1) + " km/sa" else "— km/sa",
            windDirection = if (fresh && windDir.isNotBlank()) windDir else "Yön —",
            humidity = if (fresh && humidity != null) "%" + format(humidity, 0) else "—%",
            dewPoint = if (fresh && dew != null) format(dew, 1) + "°" else "—°",
            pressure = if (fresh && pressure != null) format(pressure, 1) + " hPa" else "— hPa",
            stationName = station.optString("station_name").ifBlank { "MGM Eyüpsultan" },
            freshness = if (fresh) "CANLI ÖLÇÜM" else "ÖLÇÜM ESKİ",
            observedAt = observedLabel,
            ageMinutes = ageMinutes,
            temperature24hDelta = delta24h,
            temperatureCompare = comparison,
            rainForecastLines = rainLines,
            temperatureNarrative = temperatureNarrative,
            daily = daily,
            history = history,
            forecastRuns = runs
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
        connection.instanceFollowRedirects = true
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Cache-Control", "no-cache, no-store, max-age=0")
        connection.setRequestProperty("Pragma", "no-cache")
        connection.setRequestProperty("User-Agent", "IstanbulHavasiAndroid/2.0")
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) throw IllegalStateException("API HTTP $status: ${body.take(150)}")
            return JSONObject(body)
        } finally {
            connection.disconnect()
        }
    }

    private fun parseHistory(array: JSONArray?): List<HistorySample> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val time = parseInstant(row.optString("observed_at_utc")
                .ifBlank { row.optString("fetched_at_utc") }) ?: return@mapNotNull null
            HistorySample(
                timeMillis = time,
                temperatureC = number(row, "temperature_c", "temperature_2m_c"),
                rain1hMm = number(row, "rain_1h_mm", "precipitation_1h_mm"),
                feelsLikeC = number(row, "feels_like_c")
            )
        }.sortedBy { it.timeMillis }
    }

    private fun parseDaily(array: JSONArray?): List<DailyForecast> {
        if (array == null) return emptyList()
        return (0 until minOf(5, array.length())).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val date = runCatching {
                LocalDate.parse(row.optString("date_istanbul").ifBlank { row.optString("date") })
            }.getOrNull() ?: return@mapNotNull null
            val high = number(row, "temperature_max_c") ?: return@mapNotNull null
            val low = number(row, "temperature_min_c") ?: return@mapNotNull null
            val rain = number(row, "precipitation_total_mm")
            DailyForecast(date, date.format(dayFormatter).replaceFirstChar { it.uppercase(tr) },
                weatherIcon(rain ?: 0.0), format(high, 0) + "°", format(low, 0) + "°", rain)
        }
    }

    private fun parseForecastPoints(array: JSONArray?): List<ForecastPoint> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val time = parseInstant(row.optString("valid_time_utc")) ?: return@mapNotNull null
            ForecastPoint(
                timeMillis = time,
                leadHour = row.optInt("forecast_hour", 0),
                temperatureC = number(row, "temperature_2m_c"),
                precipitationMm = number(row, "precipitation_6h_mm"),
                windKmh = number(row, "wind_speed_10m_kmh"),
                windDirectionDeg = number(row, "wind_direction_10m_deg")
            )
        }.sortedBy { it.timeMillis }
    }

    private fun parseForecastRuns(document: JSONObject?): List<ForecastRun> {
        val comparison = document?.optJSONArray("comparison_runs") ?: JSONArray()
        val selected = (0 until comparison.length()).mapNotNull { comparison.optJSONObject(it) }
            .sortedBy { parseInstant(it.optString("run_id_utc")) ?: 0L }
            .takeLast(4)
        return selected.mapNotNull { run ->
            val runTime = parseInstant(run.optString("run_id_utc")) ?: return@mapNotNull null
            val label = Instant.ofEpochMilli(runTime).atZone(ZoneOffset.UTC).format(DateTimeFormatter.ofPattern("HH'Z'"))
            ForecastRun(label, runTime, parseForecastPoints(run.optJSONArray("forecast_6_hourly")))
        }
    }

    private fun buildRainLines(points: List<ForecastPoint>): List<String> {
        if (points.isEmpty()) return listOf("Önümüzdeki günler için GFS yağış verisi bekleniyor.")
        val now = System.currentTimeMillis()
        val zone = istanbul
        val today = LocalDate.now(zone)
        val stepHours = points.zipWithNext { a, b -> (b.timeMillis - a.timeMillis) / 3_600_000.0 }
            .filter { it > 0 && it <= 12 }.sorted().let { it.getOrNull(it.size / 2) ?: 3.0 }
        return (0..4).map { offset ->
            val date = today.plusDays(offset.toLong())
            val dayPoints = points.filter {
                Instant.ofEpochMilli(it.timeMillis).atZone(zone).toLocalDate() == date &&
                    it.timeMillis > now - stepHours * 3_600_000.0
            }
            val wet = dayPoints.filter { (it.precipitationMm ?: 0.0) >= 0.2 }
            val dayLabel = date.format(DateTimeFormatter.ofPattern("EEEE", tr))
                .replaceFirstChar { it.uppercase(tr) }
            if (wet.isEmpty()) return@map "$dayLabel · yağış yok"
            val spells = mutableListOf<MutableList<ForecastPoint>>()
            wet.forEach { point ->
                val last = spells.lastOrNull()
                if (last == null || point.timeMillis - last.last().timeMillis > (stepHours * 3_600_000.0 + 60_000.0)) {
                    spells.add(mutableListOf(point))
                } else last.add(point)
            }
            spells.joinToString(" / ") { spell ->
                val start = Instant.ofEpochMilli(spell.first().timeMillis).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm"))
                val endTime = spell.last().timeMillis + (stepHours * 3_600_000.0).toLong()
                val end = Instant.ofEpochMilli(endTime).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm"))
                val total = spell.sumOf { max(0.0, it.precipitationMm ?: 0.0) }
                "$dayLabel · $start–$end · ${format(total, 1)} mm"
            }
        }
    }

    private fun buildTemperatureNarrative(
        currentTemp: Double?,
        points: List<ForecastPoint>,
        daily: List<DailyForecast>
    ): String {
        if (points.isEmpty() || daily.size < 3) {
            return "Önümüzdeki beş gün için yeterli GFS sıcaklık tahmini henüz yayımlanmadı."
        }
        val today = LocalDate.now(istanbul)
        val means = daily.mapNotNull { day ->
            val values = points.filter {
                Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() == day.date
            }.mapNotNull { it.temperatureC }
            if (values.isEmpty()) null else day.date to values.average()
        }
        if (means.size < 3) return "Beş günlük sıcaklık eğilimi için yeterli model noktası yok."
        val now = System.currentTimeMillis()
        val near = points.filter {
            it.timeMillis >= now && it.timeMillis <= now + 12 * 3_600_000L
        }.mapNotNull { it.temperatureC }
        val baseline = if (currentTemp != null && near.isNotEmpty()) (currentTemp + near.average()) / 2
            else currentTemp ?: means.first().second
        val deltas = means.mapIndexed { index, item ->
            item.first to (item.second - if (index == 0) baseline else means[index - 1].second)
        }
        val significant = deltas.indexOfFirst { abs(it.second) >= 1.0 }
        val summary = if (significant < 0) {
            "Önümüzdeki beş gün boyunca sıcaklık belirgin değişim göstermeden stabil seyrediyor."
        } else {
            val (date, delta) = deltas[significant]
            val days = date.toEpochDay() - today.toEpochDay()
            val whenText = when (days) {
                0L -> "bugün"; 1L -> "yarın"; else -> "$days gün sonra"
            }
            if (delta >= 1.0) {
                "Belirgin ısınma $whenText başlıyor; günlük ortalama yaklaşık ${format(delta, 1)}°C yükseliyor."
            } else {
                "Sıcaklık $whenText düşmeye başlıyor; günlük ortalama yaklaşık ${format(abs(delta), 1)}°C azalıyor."
            }
        }
        val lodos = points.filter {
            val day = Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate()
            day >= today && day <= today.plusDays(4) &&
                (it.windKmh ?: 0.0) >= 10.0 &&
                it.windDirectionDeg != null && it.windDirectionDeg in 157.5..247.5
        }.groupBy { Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() }.keys.sorted()
        val lodosText = if (lodos.isEmpty()) "" else " ${lodos.first().format(DateTimeFormatter.ofPattern("EEEE", tr))} günü Lodos bekleniyor."
        val currentText = currentTemp?.let { " Eyüpsultan şu an ${format(it, 1)}°C." } ?: ""
        return summary + lodosText + currentText
    }

    private fun number(json: JSONObject, vararg keys: String): Double? {
        for (key in keys) {
            if (!json.has(key) || json.isNull(key)) continue
            val value = json.optDouble(key, Double.NaN)
            if (value.isFinite()) return value
        }
        return null
    }

    private fun parseInstant(value: String): Long? {
        if (value.isBlank()) return null
        return runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()
            ?: runCatching { java.time.OffsetDateTime.parse(value).toInstant().toEpochMilli() }.getOrNull()
    }

    private fun format(value: Double, digits: Int): String =
        String.format(tr, "%.${digits}f", value).replace('.', ',')

    private fun weatherIcon(rain: Double): String = when {
        rain >= 5.0 -> "🌧"
        rain >= 1.0 -> "🌦"
        else -> "⛅"
    }

    private fun turkishWind(value: String): String {
        return when (value.uppercase(Locale.ROOT)) {
            "N" -> "Kuzey"; "NNE" -> "Kuzey-kuzeydoğu"; "NE" -> "Kuzeydoğu"; "ENE" -> "Doğu-kuzeydoğu"
            "E" -> "Doğu"; "ESE" -> "Doğu-güneydoğu"; "SE" -> "Güneydoğu"; "SSE" -> "Güney-güneydoğu"
            "S" -> "Güney"; "SSW" -> "Güney-güneybatı"; "SW" -> "Güneybatı"; "WSW" -> "Batı-güneybatı"
            "W" -> "Batı"; "WNW" -> "Batı-kuzeybatı"; "NW" -> "Kuzeybatı"; "NNW" -> "Kuzey-kuzeybatı"
            else -> value
        }
    }
}
