package com.muhsin.istanbulhavasi.widget

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.InetAddress
import java.net.UnknownHostException
import java.net.URLEncoder
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan
import kotlin.math.sqrt
import kotlin.math.max
import kotlin.math.min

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
    val temperatureC: Double?,
    val precipitationMm: Double?,
    val windKmh: Double?,
    val windDirectionDeg: Double?
)

data class WeatherSnapshot(
    val stationKey: String,
    val temperature: String,
    val feelsLike: String,
    val feelsLikeRange: String,
    val rain: String,
    val wind: String,
    val windDirection: String,
    val humidity: String,
    val wetBulb: String,
    val pressure: String,
    val stationName: String,
    val freshness: String,
    val observedAt: String,
    val ageMinutes: Double?,
    val sunTimes: String,
    val weatherIcon: String,
    val currentBrief: String,
    val forecastHeadline: String,
    val temperatureCompare: String,
    val temperature24hDelta: Double?,
    val temperatureMin24h: Double?,
    val temperatureMax24h: Double?,
    val rainMin24h: Double?,
    val rainMax24h: Double?,
    val historyCount: Int,
    val rainHistoryCount: Int,
    val historyCoverageHours: Double,
    val rainHistoryCoverageHours: Double,
    val rainForecastLines: List<String>,
    val temperatureNarrative: String,
    val daily: List<DailyForecast>,
    val history: List<HistorySample>,
    val rainHistory: List<HistorySample>
)

object WeatherRepository {
    private fun wetBulbTemperature(tempC: Double?, humidityPercent: Double?): Double? {
        if (tempC == null || humidityPercent == null ||
            tempC < -20.0 || tempC > 50.0 ||
            humidityPercent < 5.0 || humidityPercent > 100.0
        ) return null
        if (humidityPercent == 100.0) return tempC
        val rh = min(humidityPercent, 99.0)
        val value = tempC * atan(0.151977 * sqrt(rh + 8.313659)) +
            atan(tempC + rh) - atan(rh - 1.676331) +
            0.00391838 * Math.pow(rh, 1.5) * atan(0.023101 * rh) - 4.686035
        return if (value.isFinite()) min(tempC, value) else null
    }

    // Use real hostnames and the OS DNS resolver. Never pin Cloudflare anycast
    // IPs: a reachable IP can vary by network and Cloudflare routing.
    private const val WEB_GATEWAY = "https://gfs-watch-web.muhsin-ulusoy.workers.dev"
    private const val STATIONS_WORKER = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev"
    private const val GFS_WORKER = "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"
    private const val SITE = "https://istanbulunhavasi.com"
    private const val WWW_SITE = "https://www.istanbulunhavasi.com"
    private data class DnsCacheEntry(
        val addresses: List<InetAddress>,
        val expiresAtElapsedMs: Long
    )

    private val dnsCache = ConcurrentHashMap<String, DnsCacheEntry>()

    // These bootstrap addresses are ONLY used to reach public DoH resolvers.
    // Weather API endpoints are never pinned to a fixed origin IP.
    private fun bootstrapAddress(host: String, ip: String): InetAddress {
        val bytes = ip.split(".").map { it.toInt().toByte() }.toByteArray()
        return InetAddress.getByAddress(host, bytes)
    }

    private val dohClient by lazy {
        OkHttpClient.Builder()
            .dns(object : Dns {
                override fun lookup(hostname: String): List<InetAddress> =
                    when (hostname.lowercase(Locale.ROOT)) {
                        "dns.google" -> listOf(
                            bootstrapAddress(hostname, "8.8.8.8"),
                            bootstrapAddress(hostname, "8.8.4.4")
                        )
                        "cloudflare-dns.com" -> listOf(
                            bootstrapAddress(hostname, "1.1.1.1"),
                            bootstrapAddress(hostname, "1.0.0.1")
                        )
                        else -> Dns.SYSTEM.lookup(hostname)
                    }
            })
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(3, TimeUnit.SECONDS)
            .callTimeout(4, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .build()
    }

    private val resilientDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val system = runCatching { Dns.SYSTEM.lookup(hostname) }.getOrNull()
            if (!system.isNullOrEmpty()) return system

            val key = hostname.lowercase(Locale.ROOT)
            val cached = dnsCache[key]
            if (cached != null && cached.expiresAtElapsedMs > android.os.SystemClock.elapsedRealtime()) {
                return cached.addresses
            }

            val resolved = resolveWithDoh(hostname)
            if (resolved.isNotEmpty()) {
                dnsCache[key] = DnsCacheEntry(
                    resolved,
                    android.os.SystemClock.elapsedRealtime() + 5 * 60_000L
                )
                return resolved
            }

            throw UnknownHostException("DNS $hostname · Android DNS and Google/Cloudflare DoH failed")
        }
    }

    private val httpClient by lazy {
        OkHttpClient.Builder()
            .dns(resilientDns)
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .callTimeout(8, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    /**
     * Android Private DNS/VPN DNS can fail for all API hosts. Resolve via two
     * independent HTTPS DNS providers, then keep the original hostname for
     * HTTPS Host, certificate validation and TLS SNI.
     */
    private fun resolveWithDoh(hostname: String): List<InetAddress> {
        val encoded = URLEncoder.encode(hostname, "UTF-8")
        val endpoints = listOf(
            "https://dns.google/resolve?name=$encoded&type=A" to "application/dns-json",
            "https://cloudflare-dns.com/dns-query?name=$encoded&type=A" to "application/dns-json"
        )
        for ((address, accept) in endpoints) {
            try {
                val request = Request.Builder()
                    .url(address)
                    .get()
                    .header("Accept", accept)
                    .header("Cache-Control", "no-cache")
                    .build()
                dohClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) return@use
                    val document = JSONObject(response.body?.string().orEmpty())
                    if (document.optInt("Status", -1) != 0) return@use
                    val answers = document.optJSONArray("Answer") ?: return@use
                    val addresses = (0 until answers.length()).mapNotNull { index ->
                        val answer = answers.optJSONObject(index) ?: return@mapNotNull null
                        if (answer.optInt("type") != 1) return@mapNotNull null
                        parseIpv4(answer.optString("data"))
                    }.distinct()
                    if (addresses.isNotEmpty()) return addresses
                }
            } catch (_: Exception) {
                // Try the independent second DoH provider.
            }
        }
        return emptyList()
    }

    private fun parseIpv4(value: String): InetAddress? {
        val parts = value.split(".")
        if (parts.size != 4) return null
        val octets = parts.map { it.toIntOrNull()?.takeIf { n -> n in 0..255 } ?: return null }
        return runCatching {
            InetAddress.getByAddress(octets.map { it.toByte() }.toByteArray())
        }.getOrNull()
    }
    private val tr = Locale("tr", "TR")
    private val istanbul = ZoneId.of("Europe/Istanbul")
    private val stampFormatter = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm", tr)
    private val dayFormatter = DateTimeFormatter.ofPattern("EEE", tr)

    suspend fun fetch(stationKey: String = "eyupsultan"): WeatherSnapshot =
        withContext(Dispatchers.IO) {
            val safeKey = stationKey.takeIf { it in setOf("enka", "eyupsultan", "sisli") } ?: "eyupsultan"
            coroutineScope {
                val cacheKey = System.currentTimeMillis() / 10_000L
                val comparisonKey = when (safeKey) {
                    "eyupsultan" -> "sisli"
                    "sisli" -> "eyupsultan"
                    else -> "sisli"
                }
                val rainKey = if (safeKey == "enka") "sisli" else safeKey

                val stationTask = async {
                    val document = getJsonWithFallback("/api/stations/$safeKey?cb=$cacheKey")
                    if (!document.optBoolean("ok")) {
                        throw IOException(document.optString("error").ifBlank { "İstasyon API yanıtı başarısız: $safeKey" })
                    }
                    document.optJSONObject("station")
                        ?: throw IOException("$safeKey istasyon verisi JSON içinde bulunamadı")
                }
                val comparisonTask = async {
                    runCatching {
                        getJsonWithFallback("/api/stations/$comparisonKey?cb=$cacheKey")
                            .optJSONObject("station")
                    }.getOrNull()
                }
                val historyTask = async {
                    runCatching {
                        getJsonWithFallback("/api/history/$safeKey?hours=72&cb=$cacheKey")
                            .optJSONArray("samples")
                    }.getOrNull()
                }
                val rainHistoryTask = async {
                    if (rainKey == safeKey) null
                    else runCatching {
                        getJsonWithFallback("/api/history/$rainKey?hours=72&cb=$cacheKey")
                            .optJSONArray("samples")
                    }.getOrNull()
                }
                val forecastTask = async {
                    runCatching {
                        getJsonWithFallback("/gfs/latest?cb=$cacheKey")
                    }.recoverCatching {
                        getJsonWithFallback("/gfs/f72?cb=$cacheKey")
                    }.getOrNull()
                }

                val station = stationTask.await()
                val comparison = comparisonTask.await()
                val history = parseHistory(historyTask.await())
                val rainHistory = if (rainKey == safeKey) history else parseHistory(rainHistoryTask.await())
                buildSnapshot(safeKey, station, comparison, history, rainHistory, forecastTask.await())
            }
        }

    private fun buildSnapshot(
        stationKey: String,
        station: JSONObject,
        comparison: JSONObject?,
        history: List<HistorySample>,
        rainHistory: List<HistorySample>,
        forecast: JSONObject?
    ): WeatherSnapshot {
        val temperature = number(station, "temperature_2m_c", "temperature_c")
        val humidity = number(station, "humidity_percent")
        val windKmh = number(station, "wind_speed_10m_kmh", "wind_speed_kmh")
        val rain = number(station, "precipitation_1h_mm", "rain_1h_mm")
        val feels = number(station, "feels_like_c")
        val pressure = number(station, "actual_station_pressure_hpa", "station_pressure_hpa", "pressure_hpa")
        val wetBulb = number(station, "wet_bulb_c") ?: wetBulbTemperature(temperature, humidity)
        val windCardinal = station.optString("wind_direction_cardinal")
        val windDirection = station.optString("wind_direction_tr").ifBlank { turkishWind(windCardinal) }
        val observedMillis = parseInstant(
            station.optString("observed_at_utc").ifBlank { station.optString("fetched_at_utc") }
        )
        val ageMinutes = observedMillis?.let {
            max(0.0, (System.currentTimeMillis() - it) / 60_000.0)
        }
        val fresh = ageMinutes != null && ageMinutes <= 20.0 && !station.optBoolean("is_stale", false)

        val recent = history.filter { it.timeMillis >= System.currentTimeMillis() - 24 * 3_600_000L }
        val temperatureValues = recent.mapNotNull { it.temperatureC }
        val rainValues = rainHistory.filter {
            it.timeMillis >= System.currentTimeMillis() - 24 * 3_600_000L
        }.mapNotNull { it.rain1hMm }
        val feelsValues = recent.mapNotNull { it.feelsLikeC }
        val temperatureMin = temperatureValues.minOrNull()
        val temperatureMax = temperatureValues.maxOrNull()
        val rainMin = rainValues.minOrNull()
        val rainMax = rainValues.maxOrNull()
        val targetTime = System.currentTimeMillis() - 24 * 3_600_000L
        val temperature24hDelta = temperature?.let { current ->
            history.filter { it.temperatureC != null }
                .minByOrNull { abs(it.timeMillis - targetTime) }
                ?.takeIf { abs(it.timeMillis - targetTime) <= 3 * 3_600_000L }
                ?.temperatureC?.let { current - it }
        }

        val otherTemp = comparison?.let { number(it, "temperature_2m_c", "temperature_c") }
        val comparisonText = if (temperature != null && otherTemp != null) {
            val difference = temperature - otherTemp
            when {
                abs(difference) < 0.15 -> "Şişli ile aynı sıcaklık"
                difference > 0 -> "Şişli'den ${format(abs(difference), 1)}° daha sıcak"
                else -> "Şişli'den ${format(abs(difference), 1)}° daha soğuk"
            }
        } else ""

        val forecastPoints = parseForecastPoints(forecast?.optJSONArray("forecast_6_hourly"))
        val daily = parseDaily(forecast?.optJSONArray("daily_summary"))
        val rainLines = buildRainLines(forecastPoints)
        val temperatureNarrative = buildTemperatureNarrative(temperature, forecastPoints, daily)
        val futureWet = forecastPoints.filter {
            it.timeMillis > System.currentTimeMillis() && (it.precipitationMm ?: 0.0) >= 0.2
        }
        val forecastHeadline = if (futureWet.isEmpty()) {
            "MeteoPT GFS tahmininde mevcut zamandan sonra belirgin yağış görünmüyor."
        } else {
            val first = futureWet.first()
            val whenLabel = Instant.ofEpochMilli(first.timeMillis).atZone(istanbul)
                .format(DateTimeFormatter.ofPattern("EEE HH:mm", tr))
            "MeteoPT GFS tahmininde ilk yağış: $whenLabel."
        }

        val windBadge = windBadge(windCardinal, windKmh)
        val rainLabel = if (rain != null && rain >= 0.1) {
            "Yağış var: ${format(rain, 1)} mm / 1 saat."
        } else "Yağış beklenmiyor."
        val currentBrief = if (windBadge.isBlank()) rainLabel else "${rainLabel.removeSuffix(".")} · $windBadge."
        val icon = when {
            rain != null && rain >= 0.2 -> "🌧"
            humidity != null && humidity >= 88.0 -> "☁️"
            else -> "🌤"
        }

        val stationName = station.optString("station_name").ifBlank {
            when (stationKey) {
                "eyupsultan" -> "MGM Eyüpsultan"
                "sisli" -> "MGM Şişli"
                else -> "ENKA Balmumcu"
            }
        }
        val stationId = station.optString("station_id").ifBlank {
            when (stationKey) {
                "eyupsultan" -> "18101"
                "sisli" -> "18401"
                else -> "ENKA"
            }
        }
        val observedLabel = observedMillis?.let {
            val stamp = Instant.ofEpochMilli(it).atZone(istanbul).format(stampFormatter)
            val ageLabel = ageMinutes?.let { minutes ->
                when {
                    minutes < 1 -> "az önce"
                    minutes < 60 -> "${minutes.toInt()} dk önce"
                    else -> "${(minutes / 60.0).toInt()} sa önce"
                }
            } ?: "zaman bilinmiyor"
            "Son ölçüm · $stamp TSİ · $ageLabel · MGM $stationId"
        } ?: "MGM $stationId · ölçüm zamanı bilinmiyor"

        val coverage = { list: List<HistorySample> ->
            if (list.size < 2) 0.0 else
                max(0.0, (list.maxOf { it.timeMillis } - list.minOf { it.timeMillis }) / 3_600_000.0)
        }
        val sun = sunTimes(LocalDate.now(istanbul))

        return WeatherSnapshot(
            stationKey = stationKey,
            temperature = if (fresh && temperature != null) format(temperature, 1) + "°" else "—°",
            feelsLike = if (fresh && feels != null) format(feels, 1) + "°" else "—°",
            feelsLikeRange = if (feelsValues.isNotEmpty()) {
                "min ${format(feelsValues.min(), 1)}° · maks ${format(feelsValues.max(), 1)}°"
            } else "",
            rain = rain?.let { format(it, 1) + " mm" } ?: "— mm",
            wind = if (fresh && windKmh != null) format(windKmh, 1) + " km/sa" else "— km/sa",
            windDirection = if (fresh && windDirection.isNotBlank()) windDirection else "—",
            humidity = if (fresh && humidity != null) format(humidity, 0) + "%" else "—%",
            wetBulb = if (fresh && wetBulb != null) format(wetBulb, 1) + "°" else "—°",
            pressure = if (fresh && pressure != null) format(pressure, 1) + " hPa" else "— hPa",
            stationName = stationName,
            freshness = if (fresh) "CANLI ÖLÇÜM" else "ÖLÇÜM ESKİ",
            observedAt = observedLabel,
            ageMinutes = ageMinutes,
            sunTimes = sun,
            weatherIcon = icon,
            currentBrief = currentBrief,
            forecastHeadline = forecastHeadline,
            temperatureCompare = comparisonText,
            temperature24hDelta = temperature24hDelta,
            temperatureMin24h = temperatureMin,
            temperatureMax24h = temperatureMax,
            rainMin24h = rainMin,
            rainMax24h = rainMax,
            historyCount = recent.size,
            rainHistoryCount = rainValues.size,
            historyCoverageHours = coverage(recent),
            rainHistoryCoverageHours = coverage(rainHistory),
            rainForecastLines = rainLines,
            temperatureNarrative = temperatureNarrative,
            daily = daily,
            history = history,
            rainHistory = rainHistory
        )
    }

    /**
     * Route each request through the shared website gateway first, then the
     * dedicated data Worker for that service, and finally the custom domains.
     * Every host is resolved normally by Android/OkHttp; no fixed IP fallback.
     */
    private fun getJsonWithFallback(path: String): JSONObject {
        val bases = when {
            path.startsWith("/api/stations/") || path.startsWith("/api/history/") ->
                listOf(SITE, STATIONS_WORKER, WEB_GATEWAY)
            path.startsWith("/gfs/") ->
                listOf(SITE, GFS_WORKER, WEB_GATEWAY)
            else -> listOf(SITE, WEB_GATEWAY)
        }
        val failures = mutableListOf<String>()
        for (base in bases) {
            val host = base.removePrefix("https://").substringBefore("/")
            try {
                return getJson(base + path)
            } catch (error: Exception) {
                val dnsCause = generateSequence(error as Throwable) { it.cause }
                    .firstOrNull { it is UnknownHostException }
                val message = if (dnsCause != null) {
                    "DNS $host"
                } else {
                    "$host: ${error.message ?: error.javaClass.simpleName}"
                }
                failures += message
            }
        }
        throw IOException("API erişilemedi · " + failures.joinToString(" | "))
    }

    private fun getJson(address: String): JSONObject {
        val request = Request.Builder()
            .url(address)
            .get()
            .header("Accept", "application/json")
            .header("Cache-Control", "no-cache, no-store, max-age=0")
            .header("Pragma", "no-cache")
            .header("User-Agent", "IstanbulHavasiAndroid/2.2")
            .build()
        httpClient.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("HTTP ${response.code} · ${body.take(130)}")
            return try {
                JSONObject(body)
            } catch (error: Exception) {
                throw IOException("JSON okunamadı: ${response.request.url.host}", error)
            }
        }
    }

    private fun parseHistory(array: JSONArray?): List<HistorySample> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val time = parseInstant(
                row.optString("fetched_at_utc")
                    .ifBlank { row.optString("observed_at_utc") }
                    .ifBlank { row.optString("logged_at_utc") }
                    .ifBlank { row.optString("bucket_utc") }
            ) ?: return@mapNotNull null
            if (row.optBoolean("is_stale", false)) return@mapNotNull null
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
        return (0 until min(5, array.length())).mapNotNull { index ->
            val row = array.optJSONObject(index) ?: return@mapNotNull null
            val date = runCatching {
                LocalDate.parse(row.optString("date_istanbul").ifBlank { row.optString("date") })
            }.getOrNull() ?: return@mapNotNull null
            val high = number(row, "temperature_max_c") ?: return@mapNotNull null
            val low = number(row, "temperature_min_c") ?: return@mapNotNull null
            val rain = number(row, "precipitation_total_mm")
            DailyForecast(
                date = date,
                label = date.format(dayFormatter).replaceFirstChar { it.uppercase(tr) },
                icon = weatherIcon(rain ?: 0.0),
                high = format(high, 0) + "°",
                low = format(low, 0) + "°",
                rainMm = rain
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
                temperatureC = number(row, "temperature_2m_c"),
                precipitationMm = number(row, "precipitation_6h_mm"),
                windKmh = number(row, "wind_speed_10m_kmh"),
                windDirectionDeg = number(row, "wind_direction_10m_deg")
            )
        }.sortedBy { it.timeMillis }
    }

    private fun buildRainLines(points: List<ForecastPoint>): List<String> {
        if (points.isEmpty()) return listOf("GFS yağış saatleri bekleniyor.")
        val now = System.currentTimeMillis()
        val today = LocalDate.now(istanbul)
        val stepHours = points.zipWithNext { a, b -> (b.timeMillis - a.timeMillis) / 3_600_000.0 }
            .filter { it > 0.0 && it <= 12.0 }.sorted().let { it.getOrNull(it.size / 2) ?: 6.0 }
        return (0..4).map { offset ->
            val date = today.plusDays(offset.toLong())
            val dayPoints = points.filter {
                Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() == date &&
                    it.timeMillis > now - stepHours * 3_600_000.0
            }
            val wet = dayPoints.filter { (it.precipitationMm ?: 0.0) >= 0.2 }
            val dayLabel = date.format(DateTimeFormatter.ofPattern("EEEE", tr))
                .replaceFirstChar { it.uppercase(tr) }
            if (wet.isEmpty()) return@map "$dayLabel · yağış yok"

            val spells = mutableListOf<MutableList<ForecastPoint>>()
            wet.forEach { point ->
                val last = spells.lastOrNull()
                if (last == null ||
                    point.timeMillis - last.last().timeMillis > stepHours * 3_600_000.0 + 60_000.0
                ) spells.add(mutableListOf(point)) else last.add(point)
            }
            spells.joinToString(" / ") { spell ->
                val start = Instant.ofEpochMilli(spell.first().timeMillis).atZone(istanbul)
                    .format(DateTimeFormatter.ofPattern("HH:mm"))
                val endTime = spell.last().timeMillis + (stepHours * 3_600_000.0).toLong()
                val end = Instant.ofEpochMilli(endTime).atZone(istanbul)
                    .format(DateTimeFormatter.ofPattern("HH:mm"))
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
        val baseline = if (currentTemp != null && near.isNotEmpty()) (currentTemp + near.average()) / 2.0
            else currentTemp ?: means.first().second
        val deltas = means.mapIndexed { index, item ->
            item.first to (item.second - if (index == 0) baseline else means[index - 1].second)
        }
        val significant = deltas.indexOfFirst { abs(it.second) >= 1.0 }
        val summary = if (significant < 0) {
            "Önümüzdeki beş gün boyunca sıcaklık belirgin değişim göstermeden stabil seyrediyor."
        } else {
            val (date, delta) = deltas[significant]
            val dayOffset = date.toEpochDay() - today.toEpochDay()
            val whenText = when (dayOffset) {
                0L -> "bugün"; 1L -> "yarın"; else -> "$dayOffset gün sonra"
            }
            if (delta >= 1.0) {
                "Belirgin ısınma $whenText başlıyor; günlük ortalama yaklaşık ${format(delta, 1)}°C yükseliyor."
            } else {
                "Sıcaklık $whenText düşmeye başlıyor; günlük ortalama yaklaşık ${format(abs(delta), 1)}°C azalıyor."
            }
        }

        val lodosDay = points.filter {
            val day = Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate()
            day >= today && day <= today.plusDays(4) &&
                (it.windKmh ?: 0.0) >= 10.0 &&
                it.windDirectionDeg != null && it.windDirectionDeg in 157.5..247.5
        }.map { Instant.ofEpochMilli(it.timeMillis).atZone(istanbul).toLocalDate() }.minOrNull()
        val lodosText = lodosDay?.let {
            " ${it.format(DateTimeFormatter.ofPattern("EEEE", tr))} günü Lodos geliyor."
        }.orEmpty()
        val currentText = currentTemp?.let { " Eyüpsultan şu an ${format(it, 1)}°C." }.orEmpty()
        return summary + lodosText + currentText
    }

    private fun sunTimes(date: LocalDate): String {
        // NOAA equation-of-time sunrise/sunset calculation for the Istanbul
        // coordinates used by the homepage (41.015 N, 28.950 E).
        val day = date.dayOfYear.toDouble()
        val gamma = 2.0 * Math.PI / 365.0 * (day - 1.0)
        val equation = 229.18 * (
            0.000075 + 0.001868 * kotlin.math.cos(gamma) -
                0.032077 * kotlin.math.sin(gamma) -
                0.014615 * kotlin.math.cos(2 * gamma) -
                0.040849 * kotlin.math.sin(2 * gamma)
            )
        val declination = 0.006918 - 0.399912 * kotlin.math.cos(gamma) +
            0.070257 * kotlin.math.sin(gamma) - 0.006758 * kotlin.math.cos(2 * gamma) +
            0.000907 * kotlin.math.sin(2 * gamma) - 0.002697 * kotlin.math.cos(3 * gamma) +
            0.00148 * kotlin.math.sin(3 * gamma)
        val latitude = Math.toRadians(41.015)
        val zenith = Math.toRadians(90.833)
        val cosineHour = kotlin.math.cos(zenith) / (kotlin.math.cos(latitude) * kotlin.math.cos(declination)) -
            kotlin.math.tan(latitude) * kotlin.math.tan(declination)
        if (cosineHour !in -1.0..1.0) return "Gün doğumu — · Gün batımı —"
        val hourAngle = Math.toDegrees(acos(cosineHour))
        val sunriseMinutes = 720.0 - 4.0 * (28.950 + hourAngle) - equation
        val sunsetMinutes = 720.0 - 4.0 * (28.950 - hourAngle) - equation
        val utcStart = date.atStartOfDay(ZoneOffset.UTC).toInstant()
        val sunrise = utcStart.plusSeconds((sunriseMinutes * 60.0).toLong())
            .atZone(istanbul).format(DateTimeFormatter.ofPattern("HH:mm"))
        val sunset = utcStart.plusSeconds((sunsetMinutes * 60.0).toLong())
            .atZone(istanbul).format(DateTimeFormatter.ofPattern("HH:mm"))
        return "Gün doğumu $sunrise · Gün batımı $sunset"
    }

    private fun windBadge(cardinal: String, speed: Double?): String {
        if ((speed ?: 0.0) < 10.5) return ""
        return when (cardinal.uppercase(Locale.ROOT)) {
            "NW", "WNW", "NNW" -> "Karayel hâkim"
            "NE", "NNE", "ENE" -> "Poyraz hâkim"
            "SW", "WSW", "SSW", "S", "SSE", "SE", "ESE" -> "Lodos hâkim"
            else -> ""
        }
    }

    private fun turkishWind(value: String): String = when (value.uppercase(Locale.ROOT)) {
        "N" -> "K"; "NNE" -> "KKD"; "NE" -> "KD"; "ENE" -> "DKD"
        "E" -> "D"; "ESE" -> "DGD"; "SE" -> "GD"; "SSE" -> "GGD"
        "S" -> "G"; "SSW" -> "GGB"; "SW" -> "GB"; "WSW" -> "BGB"
        "W" -> "B"; "WNW" -> "BKB"; "NW" -> "KB"; "NNW" -> "KKB"
        else -> value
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
        rain >= 0.5 -> "🌦"
        else -> "🌤"
    }
}
