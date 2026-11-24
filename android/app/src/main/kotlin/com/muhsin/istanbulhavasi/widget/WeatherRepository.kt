package com.muhsin.istanbulhavasi.widget

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.UnknownHostException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max

data class HistorySample(
    val timeMillis: Long,
    val temperatureC: Double?,
    val rain1hMm: Double?,
    val feelsLikeC: Double?
)

data class WeatherSnapshot(
    val stationKey: String,
    val stationName: String,
    val temperature: String,
    val feelsLike: String,
    val feelsLikeRange: String,
    val rain: String,
    val wind: String,
    val windDirection: String,
    val humidity: String,
    val dewPoint: String,
    val pressure: String,
    val weatherIcon: String,
    val freshness: String,
    val observedAt: String,
    val ageMinutes: Double?,
    val sunTimes: String,
    val temperatureCompare: String,
    val temperature24hDelta: Double?,
    val currentBrief: String,
    val forecastRainBrief: String,
    val rainForecastLines: List<String>,
    val temperatureNarrative: String,
    val history: List<HistorySample>,
    val rainHistory: List<HistorySample>
)

object WeatherRepository {
    private const val SITE_HOST = "istanbulunhavasi.com"
    private const val SITE_BASE_URL = "https://$SITE_HOST"
    private const val CONNECT_TIMEOUT_SECONDS = 8L
    private const val READ_TIMEOUT_SECONDS = 12L

    private val tr = Locale("tr", "TR")
    private val istanbul = ZoneId.of("Europe/Istanbul")
    private val stampFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm", tr)
    private val dayFormatter = DateTimeFormatter.ofPattern("EEEE", tr)

    /*
     * Cloudflare edge addresses published for istanbulunhavasi.com.
     * OkHttp keeps the URL hostname for TLS SNI, certificate validation and
     * the HTTP Host header. These addresses are only a fallback if Android's
     * configured DNS resolver cannot resolve the domain.
     */
    private val siteBootstrapAddresses by lazy {
        listOf(
            InetAddress.getByName("104.21.11.161"),
            InetAddress.getByName("172.67.166.106")
        )
    }

    private val http by lazy {
        OkHttpClient.Builder()
            .dns(object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    val system = runCatching { Dns.SYSTEM.lookup(hostname) }.getOrDefault(emptyList())
                    if (hostname.equals(SITE_HOST, ignoreCase = true) ||
                        hostname.equals("www.$SITE_HOST", ignoreCase = true)) {
                        val combined = (system + siteBootstrapAddresses).distinct()
                        if (combined.isNotEmpty()) return combined
                    }
                    if (system.isNotEmpty()) return system
                    throw UnknownHostException("DNS: $hostname çözümlenemedi")
                }
            })
            .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .readTimeout(READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .callTimeout(25, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    suspend fun fetch(context: Context): WeatherSnapshot = withContext(Dispatchers.IO) {
        val stationKey = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_STATION, "eyupsultan")
            ?.takeIf { it in VALID_STATIONS } ?: "eyupsultan"
        val comparisonKey = when (stationKey) {
            "enka" -> "eyupsultan"
            "eyupsultan" -> "sisli"
            else -> "eyupsultan"
        }
        val rainKey = if (stationKey == "eyupsultan") "eyupsultan" else "sisli"
        val cacheKey = System.currentTimeMillis()

        coroutineScope {
            val selectedTask = async { fetchStation(stationKey, cacheKey) }
            val comparisonTask = async {
                if (comparisonKey == stationKey) null
                else runCatching { fetchStation(comparisonKey, cacheKey) }.getOrNull()
            }
            val rainStationTask = async {
                if (rainKey == stationKey) null
                else if (rainKey == comparisonKey) comparisonTask.await()
                else runCatching { fetchStation(rainKey, cacheKey) }.getOrNull()
            }
            val historyTask = async {
                runCatching { fetchHistory(stationKey, cacheKey) }.getOrDefault(emptyList())
            }
            val rainHistoryTask = async {
                if (rainKey == stationKey) historyTask.await()
                else runCatching { fetchHistory(rainKey, cacheKey) }.getOrDefault(emptyList())
            }
            val forecastTask = async {
                runCatching { getJson("$SITE_BASE_URL/gfs/latest?cb=$cacheKey") }
                    .recoverCatching { getJson("$SITE_BASE_URL/gfs/f72?cb=$cacheKey") }
                    .getOrNull()
            }

            val station = selectedTask.await()
            val comparison = comparisonTask.await()
            val rainStation = rainStationTask.await() ?: station
            buildSnapshot(
                stationKey = stationKey,
                station = station,
                comparison = comparison,
                rainStation = rainStation,
                history = historyTask.await(),
                rainHistory = rainHistoryTask.await(),
                forecast = forecastTask.await()
            )
        }
    }

    private fun fetchStation(key: String, cacheKey: Long): JSONObject {
        val document = getJson("$SITE_BASE_URL/api/stations/$key?cb=$cacheKey")
        if (!document.optBoolean("ok")) {
            throw IllegalStateException(document.optString("error").ifBlank { "İstasyon verisi yok: $key" })
        }
        return document.optJSONObject("station")
            ?: throw IllegalStateException("İstasyon yanıtında station alanı yok: $key")
    }

    private fun fetchHistory(key: String, cacheKey: Long): List<HistorySample> {
        val document = getJson("$SITE_BASE_URL/api/history/$key?hours=72&cb=$cacheKey")
        return parseHistory(document.optJSONArray("samples") ?: document.optJSONArray("history"))
    }

    private fun getJson(address: String): JSONObject {
        val request = Request.Builder()
            .url(address)
            .get()
            .header("Accept", "application/json")
            .header("Cache-Control", "no-cache, no-store, max-age=0")
            .header("Pragma", "no-cache")
            .header("User-Agent", "IstanbulHavasiAndroid/1.2")
            .build()

        http.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IllegalStateException("API HTTP ${response.code}: ${body.take(180)}")
            }
            return try {
                JSONObject(body)
            } catch (error: Exception) {
                throw IllegalStateException("API JSON okunamadı: ${response.request.url.host}", error)
            }
        }
    }

    private fun buildSnapshot(
        stationKey: String,
        station: JSONObject,
        comparison: JSONObject?,
        rainStation: JSONObject,
        history: List<HistorySample>,
        rainHistory: List<HistorySample>,
        forecast: JSONObject?
    ): WeatherSnapshot {
        val temperature = number(station, "temperature_2m_c", "temperature_c")
        val humidity = number(station, "humidity_percent")
        val wind = number(station, "wind_speed_10m_kmh", "wind_speed_kmh")
        val feels = number(station, "feels_like_c")
        val pressure = number(station, "pressure_hpa", "actual_station_pressure_hpa", "station_pressure_hpa")
        val dew = number(station, "dew_point_c")
        val rain = number(rainStation, "precipitation_1h_mm", "rain_1h_mm")
        val directionCardinal = station.optString("wind_direction_cardinal")
        val windDirection = station.optString("wind_direction_tr")
            .ifBlank { turkishWind(directionCardinal) }
        val observedRaw = station.optString("observed_at_utc")
            .ifBlank { station.optString("fetched_at_utc") }
        val observedMillis = parseInstant(observedRaw)
        val ageMinutes = observedMillis?.let {
            max(0.0, (System.currentTimeMillis() - it) / 60_000.0)
        }
        val isFresh = ageMinutes != null && ageMinutes <= 90.0 && !station.optBoolean("is_stale", false)

        val temperatureCompare = buildStationComparison(station, comparison)
        val temperature24hDelta = temperature?.let { current ->
            val target = System.currentTimeMillis() - 24 * 60 * 60_000L
            history.filter { it.temperatureC != null }
                .minByOrNull { abs(it.timeMillis - target) }
                ?.takeIf { abs(it.timeMillis - target) <= 3 * 60 * 60_000L }
                ?.temperatureC
                ?.let { current - it }
        }

        val observedLabel = observedMillis?.let {
            val date = Instant.ofEpochMilli(it).atZone(istanbul).format(stampFormatter)
            val ageLabel = when {
                ageMinutes == null -> "zaman bilinmiyor"
                ageMinutes < 1.0 -> "az önce"
                ageMinutes < 60.0 -> "${ageMinutes.toInt()} dk önce"
                else -> "${(ageMinutes / 60.0).toInt()} sa önce"
            }
            val source = when (stationKey) {
                "enka" -> "ENKA WeatherLink"
                "sisli" -> "MGM 18401"
                else -> "MGM 18101"
            }
            "Son ölçüm · $date TSİ · $ageLabel · $source"
        } ?: "Ölçüm zamanı bilinmiyor"

        val forecastPoints = parseForecastPoints(forecast?.optJSONArray("forecast_6_hourly"))
        val daily = parseDaily(forecast?.optJSONArray("daily_summary"))
        val rainLines = buildRainLines(forecastPoints)
        val rainFutureBrief = buildRainBrief(forecastPoints)
        val temperatureNarrative = buildTemperatureNarrative(temperature, forecastPoints, daily)
        val currentBrief = buildCurrentBrief(
            rain = rain,
            windKmh = wind,
            windDirectionDegrees = number(station, "wind_direction", "wind_direction_degrees"),
            cardinal = directionCardinal
        )

        val feelsValues = history.filter {
            it.timeMillis >= System.currentTimeMillis() - 24 * 60 * 60_000L
        }.mapNotNull { it.feelsLikeC }
        val archivedMin = number(station, "feels_like_24h_min_c")
        val archivedMax = number(station, "feels_like_24h_max_c")
        val feelsRange = when {
            archivedMin != null && archivedMax != null ->
                "min ${format(archivedMin, 1)}° · maks ${format(archivedMax, 1)}°"
            feelsValues.isNotEmpty() ->
                "min ${format(feelsValues.min(), 1)}° · maks ${format(feelsValues.max(), 1)}°"
            else -> ""
        }

        return WeatherSnapshot(
            stationKey = stationKey,
            stationName = station.optString("station_name").ifBlank {
                when (stationKey) {
                    "enka" -> "ENKA Balmumcu"
                    "sisli" -> "MGM Şişli"
                    else -> "MGM Eyüpsultan"
                }
            },
            temperature = if (isFresh && temperature != null) format(temperature, 1) + "°" else "—°",
            feelsLike = if (isFresh && feels != null) format(feels, 1) + "°" else "—°",
            feelsLikeRange = feelsRange,
            rain = rain?.let { format(it, 1) + " mm" } ?: "— mm",
            wind = if (isFresh && wind != null) format(wind, 1) + " km/sa" else "— km/sa",
            windDirection = if (isFresh && windDirection.isNotBlank()) windDirection else "Yön —",
            humidity = if (isFresh && humidity != null) format(humidity, 0) + "%" else "—%",
            dewPoint = if (isFresh && dew != null) format(dew, 1) + "°" else "—°",
            pressure = if (isFresh && pressure != null) format(pressure, 1) + " hPa" else "— hPa",
            weatherIcon = when {
                (rain ?: 0.0) >= 0.2 -> "🌧"
                (wind ?: 0.0) >= 25.0 -> "🌬"
                else -> "🌤"
            },
            freshness = when {
                isFresh && ageMinutes != null && ageMinutes <= 20.0 -> "CANLI ÖLÇÜM"
                isFresh -> "ÖLÇÜM GECİKMİŞ"
                else -> "ÖLÇÜM ESKİ"
            },
            observedAt = observedLabel,
            ageMinutes = ageMinutes,
            sunTimes = sunriseSunsetText(),
            temperatureCompare = temperatureCompare,
            temperature24hDelta = temperature24hDelta,
            currentBrief = currentBrief,
            forecastRainBrief = rainFutureBrief,
            rainForecastLines = rainLines,
            temperatureNarrative = temperatureNarrative,
            history = history,
            rainHistory = rainHistory
        )
    }

    private fun buildStationComparison(station: JSONObject, other: JSONObject?): String {
        if (other == null) return ""
        val ownAt = parseInstant(station.optString("observed_at_utc").ifBlank { station.optString("fetched_at_utc") })
        val otherAt = parseInstant(other.optString("observed_at_utc").ifBlank { other.optString("fetched_at_utc") })
        if (ownAt == null || otherAt == null || abs(ownAt - otherAt) > 30 * 60_000L) return ""
        val own = number(station, "temperature_2m_c", "temperature_c") ?: return ""
        val ref = number(other, "temperature_2m_c", "temperature_c") ?: return ""
        val otherName = other.optString("station_name").ifBlank { "Diğer istasyon" }
        val delta = own - ref
        return when {
            abs(delta) < 0.15 -> "$otherName ile aynı sıcaklık"
            delta > 0 -> "$otherName'den ${format(abs(delta), 1)}° daha sıcak"
            else -> "$otherName'den ${format(abs(delta), 1)}° daha soğuk"
        }
    }

    private fun buildCurrentBrief(
        rain: Double?,
        windKmh: Double?,
        windDirectionDegrees: Double?,
        cardinal: String
    ): String {
        val rainText = when {
            rain == null -> "Yağış ölçümü yok"
            rain >= 0.1 -> "Yağış var · ${format(rain, 1)} mm"
            else -> "Yağış yok"
        }
        val speed = windKmh ?: 0.0
        val direction = cardinal.uppercase(Locale.ROOT)
        val sector = when {
            windDirectionDegrees != null && windDirectionDegrees in 292.5..337.5 -> "Karayel"
            windDirectionDegrees != null && windDirectionDegrees in 22.5..67.5 -> "Poyraz"
            windDirectionDegrees != null && windDirectionDegrees in 202.5..247.5 -> "Lodos"
            direction in listOf("NW", "NNW", "WNW") -> "Karayel"
            direction in listOf("NE", "NNE", "ENE") -> "Poyraz"
            direction in listOf("SW", "SSW", "WSW") -> "Lodos"
            else -> ""
        }
        return if (speed >= 10.5 && sector.isNotBlank()) "$rainText · $sector hâkim" else rainText
    }

    private fun buildRainBrief(points: List<ForecastPoint>): String {
        val future = points.filter { it.timeMillis >= System.currentTimeMillis() }
        if (future.isEmpty()) return "MeteoPT GFS tahmininde kullanılabilir gelecek yağış verisi yok."
        val wet = future.filter { (it.precipitationMm ?: 0.0) >= 0.2 }
        if (wet.isEmpty()) return "MeteoPT GFS tahmininde mevcut zamandan sonra belirgin yağış görünmüyor."
        val first = wet.first()
        val day = Instant.ofEpochMilli(first.timeMillis).atZone(istanbul)
            .format(dayFormatter).replaceFirstChar { it.uppercase(tr) }
        val clock = Instant.ofEpochMilli(first.timeMillis).atZone(istanbul)
            .format(DateTimeFormatter.ofPattern("HH:mm", tr))
        return "MeteoPT GFS tahmininde ilk yağış $day günü $clock civarında bekleniyor."
    }

    private fun buildRainLines(points: List<ForecastPoint>): List<String> {
        if (points.isEmpty()) return listOf("GFS yağış tahmini bekleniyor.")
        val now = System.currentTimeMillis()
        val today = LocalDate.now(istanbul)
        val stepHours = points.zipWithNext { a, b -> (b.timeMillis - a.timeMillis) / 3_600_000.0 }
            .filter { it > 0.0 && it <= 12.0 }
            .sorted()
            .let { it.getOrNull(it.size / 2) ?: 3.0 }
        return (0..4).map { offset ->
            val date = today.plusDays(offset.toLong())
            val dayPoints = points.filter {
                it.timeMillis >= now &&
                    Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() == date
            }
            val wet = dayPoints.filter { (it.precipitationMm ?: 0.0) >= 0.2 }
            val dayLabel = date.format(dayFormatter).replaceFirstChar { it.uppercase(tr) }
            if (wet.isEmpty()) return@map "$dayLabel · yağış yok"

            val periods = mutableListOf<MutableList<ForecastPoint>>()
            wet.forEach { point ->
                val current = periods.lastOrNull()
                if (current == null ||
                    point.timeMillis - current.last().timeMillis > (stepHours * 3_600_000.0 + 60_000.0)
                ) {
                    periods.add(mutableListOf(point))
                } else {
                    current.add(point)
                }
            }
            periods.joinToString(" / ") { period ->
                val start = Instant.ofEpochMilli(period.first().timeMillis).atZone(istanbul)
                    .format(DateTimeFormatter.ofPattern("HH:mm", tr))
                val endTime = period.last().timeMillis + (stepHours * 3_600_000.0).toLong()
                val end = Instant.ofEpochMilli(endTime).atZone(istanbul)
                    .format(DateTimeFormatter.ofPattern("HH:mm", tr))
                val amount = period.sumOf { max(0.0, it.precipitationMm ?: 0.0) }
                "$dayLabel · $start–$end · ${format(amount, 1)} mm"
            }
        }
    }

    private fun buildTemperatureNarrative(
        currentTemperature: Double?,
        points: List<ForecastPoint>,
        daily: List<DailyForecast>
    ): String {
        if (currentTemperature == null || points.isEmpty() || daily.size < 3) {
            return "Eyüpsultan ölçümü ve beş günlük sıcaklık tahmini bekleniyor."
        }
        val today = LocalDate.now(istanbul)
        val windows = daily.mapNotNull { day ->
            val values = points.filter {
                Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() == day.date
            }.mapNotNull { it.temperatureC }
            if (values.isEmpty()) null else day.date to values.average()
        }
        if (windows.size < 3) {
            return "Önümüzdeki 5 gün için yeterli sıcaklık tahmini henüz yayımlanmadı. Eyüpsultan şu an ${format(currentTemperature, 1)}°C."
        }
        val now = System.currentTimeMillis()
        val near = points.filter {
            it.timeMillis >= now && it.timeMillis <= now + 12 * 3_600_000L
        }.mapNotNull { it.temperatureC }
        val baseline = if (near.isEmpty()) currentTemperature else (currentTemperature + near.average()) / 2.0
        val deltas = windows.mapIndexed { index, item ->
            item.first to (item.second - if (index == 0) baseline else windows[index - 1].second)
        }
        val significant = deltas.indexOfFirst { abs(it.second) >= 1.0 }
        val trendText = if (significant < 0) {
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
        }.map { Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() }.distinct().sorted()
        val lodosText = lodos.firstOrNull()?.let {
            " ${it.format(dayFormatter).replaceFirstChar { c -> c.uppercase(tr) }} günü Lodos geliyor."
        }.orEmpty()
        return trendText + lodosText + " Eyüpsultan şu an ${format(currentTemperature, 1)}°C."
    }

    private fun parseHistory(array: JSONArray?): List<HistorySample> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val time = parseInstant(
                row.optString("observed_at_utc")
                    .ifBlank { row.optString("fetched_at_utc") }
                    .ifBlank { row.optString("logged_at_utc") }
            ) ?: return@mapNotNull null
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
            DailyForecast(
                date, date.format(dayFormatter).replaceFirstChar { it.uppercase(tr) },
                weatherIcon(rain ?: 0.0), format(high, 0) + "°", format(low, 0) + "°", rain
            )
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

    private fun sunriseSunsetText(): String {
        val date = LocalDate.now(istanbul)
        val day = date.dayOfYear.toDouble()
        val latitude = Math.toRadians(41.014)
        val longitude = 28.950
        val sunrise = solarTimeUtc(day, latitude, longitude, true)
        val sunset = solarTimeUtc(day, latitude, longitude, false)
        fun clock(hourUtc: Double): String {
            val localMinutes = (((hourUtc + 3.0) % 24.0) * 60.0).toInt()
            return String.format(tr, "%02d:%02d", localMinutes / 60, localMinutes % 60)
        }
        return "Gün doğumu ${clock(sunrise)} · Gün batımı ${clock(sunset)}"
    }

    private fun solarTimeUtc(day: Double, latitude: Double, longitude: Double, sunrise: Boolean): Double {
        val lngHour = longitude / 15.0
        val t = day + ((if (sunrise) 6.0 else 18.0) - lngHour) / 24.0
        val meanAnomaly = 0.9856 * t - 3.289
        val trueLongitude = normalizeDegrees(
            meanAnomaly + 1.916 * sinDeg(meanAnomaly) + 0.020 * sinDeg(2 * meanAnomaly) + 282.634
        )
        var rightAscension = normalizeDegrees(
            Math.toDegrees(kotlin.math.atan(0.91764 * kotlin.math.tan(Math.toRadians(trueLongitude))))
        )
        rightAscension += kotlin.math.floor(trueLongitude / 90.0) * 90.0 -
            kotlin.math.floor(rightAscension / 90.0) * 90.0
        rightAscension /= 15.0
        val sinDeclination = 0.39782 * sinDeg(trueLongitude)
        val cosDeclination = kotlin.math.cos(kotlin.math.asin(sinDeclination))
        val cosineHour = (
            kotlin.math.cos(Math.toRadians(90.833)) -
                sinDeclination * kotlin.math.sin(latitude)
            ) / (cosDeclination * kotlin.math.cos(latitude))
        val hourAngle = if (sunrise) 360.0 - Math.toDegrees(kotlin.math.acos(cosineHour.coerceIn(-1.0, 1.0)))
            else Math.toDegrees(kotlin.math.acos(cosineHour.coerceIn(-1.0, 1.0)))
        val localMeanTime = hourAngle / 15.0 + rightAscension - 0.06571 * t - 6.622
        return ((localMeanTime - lngHour) % 24.0 + 24.0) % 24.0
    }

    private fun normalizeDegrees(value: Double): Double = ((value % 360.0) + 360.0) % 360.0
    private fun sinDeg(value: Double): Double = kotlin.math.sin(Math.toRadians(value))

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

    private fun weatherIcon(rain: Double): String = when {
        rain >= 5.0 -> "🌧"; rain >= 1.0 -> "🌦"; else -> "⛅"
    }

    private fun turkishWind(value: String): String = when (value.uppercase(Locale.ROOT)) {
        "N" -> "Kuzey"; "NNE" -> "Kuzey-kuzeydoğu"; "NE" -> "Kuzeydoğu"; "ENE" -> "Doğu-kuzeydoğu"
        "E" -> "Doğu"; "ESE" -> "Doğu-güneydoğu"; "SE" -> "Güneydoğu"; "SSE" -> "Güney-güneydoğu"
        "S" -> "Güney"; "SSW" -> "Güney-güneybatı"; "SW" -> "Güneybatı"; "WSW" -> "Batı-güneybatı"
        "W" -> "Batı"; "WNW" -> "Batı-kuzeybatı"; "NW" -> "Kuzeybatı"; "NNW" -> "Kuzey-kuzeybatı"
        else -> value
    }

    private fun format(value: Double, digits: Int): String =
        String.format(tr, "%.${digits}f", value).replace('.', ',')

    private const val PREFS = "istanbul-havasi-widget"
    private const val KEY_STATION = "station-key"
    private val VALID_STATIONS = setOf("enka", "eyupsultan", "sisli")
}
