package com.muhsin.icsensor

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * Sesli sabah bülteni: her gün seçilen saatte siteden bülten metnini alıp Türkçe okur.
 * Basınç/termometre gönderiminden tamamen ayrıdır (ayrı alarm, ayrı servis).
 */
object Bulletin {
    /** Önce sitenin kendi adresi, olmazsa doğrudan Worker adresi. */
    val URLS = listOf(
        "https://istanbulunhavasi.com/api/bulletin?format=text",
        "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/api/bulletin?format=text"
    )
    private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    private val DAY_CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM HH:mm")

    /** Bir sonraki çalma anı: bugün o saat geçmediyse bugün, geçtiyse yarın. */
    fun nextTriggerMillis(nowMillis: Long, hour: Int, minute: Int, zone: ZoneId): Long {
        val now = ZonedDateTime.ofInstant(Instant.ofEpochMilli(nowMillis), zone)
        var at = ZonedDateTime.of(now.toLocalDate(), LocalTime.of(hour, minute), zone)
        if (!at.isAfter(now.plusSeconds(30))) at = ZonedDateTime.of(now.toLocalDate().plusDays(1), LocalTime.of(hour, minute), zone)
        return at.toInstant().toEpochMilli()
    }

    fun clockLabel(hour: Int, minute: Int): String = LocalTime.of(hour, minute).format(CLOCK)

    fun stampLabel(millis: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        ZonedDateTime.ofInstant(Instant.ofEpochMilli(millis), zone).format(DAY_CLOCK)

    /** Metni paragraf ve cümlelere böler; her parça TTS sınırının (4000) çok altında kalır. */
    fun speechChunks(text: String, maxChars: Int = 400): List<String> {
        val out = ArrayList<String>()
        for (paragraph in text.split('\n').map { it.trim() }.filter { it.isNotEmpty() }) {
            if (paragraph.length <= maxChars) { out += paragraph; continue }
            var current = StringBuilder()
            for (sentence in paragraph.split(Regex("(?<=[.!?])\\s+"))) {
                if (current.isNotEmpty() && current.length + sentence.length + 1 > maxChars) {
                    out += current.toString(); current = StringBuilder()
                }
                if (current.isNotEmpty()) current.append(' ')
                current.append(sentence)
            }
            if (current.isNotEmpty()) out += current.toString()
        }
        return out
    }

    /** Bülten metnini indirir; adreslerin hepsi başarısızsa IOException atar. Ana iş parçacığında çağrılmamalı. */
    fun fetchText(urls: List<String> = URLS): String {
        var last: Exception? = null
        for (url in urls) {
            val conn = URL(url).openConnection() as HttpURLConnection
            try {
                conn.connectTimeout = 15000
                conn.readTimeout = 30000
                conn.setRequestProperty("Accept", "text/plain")
                conn.setRequestProperty("Cache-Control", "no-cache")
                val code = conn.responseCode
                if (code in 200..299) {
                    val text = conn.inputStream.use { it.readBytes() }.toString(Charsets.UTF_8).trim()
                    if (text.length >= 20) return text
                    last = IOException("boş bülten")
                } else {
                    try { conn.errorStream?.use { it.readBytes() } } catch (_: IOException) {}
                    last = IOException("sunucu $code")
                }
            } catch (e: Exception) {
                last = e
            } finally {
                conn.disconnect()
            }
        }
        throw IOException(last?.message ?: "bülten alınamadı")
    }

    /** Ayara göre alarmı kurar ya da kaldırır; sonraki çalma zamanını ayarlara yazar. */
    fun schedule(context: Context) {
        val store = Store(context)
        val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = alarmIntent(context)
        alarms.cancel(pending)
        if (!store.bulletinEnabled) {
            store.bulletinNext = 0L
            return
        }
        val at = nextTriggerMillis(System.currentTimeMillis(), store.bulletinHour, store.bulletinMinute, ZoneId.systemDefault())
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
            }
        } catch (_: SecurityException) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        }
        store.bulletinNext = at
    }

    private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 7,
        Intent(context, BulletinReceiver::class.java).setAction(BulletinReceiver.ACTION_ALARM),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
}
