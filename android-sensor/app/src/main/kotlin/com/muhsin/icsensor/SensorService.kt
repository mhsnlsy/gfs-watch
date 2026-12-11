package com.muhsin.icsensor

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Ön plan servisi: her ~30 dakikada bir Bluetooth termometresini (seçildiyse) ve telefonun
 * barometresini (varsa) okur, siteye gönderir.
 * Zamanlama AlarmManager ile yapılır (Handler, telefon uykudayken çalışmaz).
 */
class SensorService : Service() {
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var store: Store

    override fun onCreate() {
        super.onCreate()
        store = Store(this)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            store.running = false
            cancelAlarm()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            goForeground(store.status)
        } catch (e: Exception) {
            store.status = "Servis başlatılamadı: ${e.message}"
            store.running = false
            stopSelf()
            return START_NOT_STICKY
        }
        store.running = true
        // Açılışta Bluetooth ve ağ henüz hazır olmayabilir; ilk okuma kısa süre bekletilir.
        val delayMs = if (intent?.action == ACTION_BOOT) BOOT_DELAY_MS else 0L
        executor.execute { cycle(delayMs) }
        return START_STICKY
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }

    private fun cycle(initialDelayMs: Long = 0L) {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:cycle")
        wakeLock.acquire(4 * 60 * 1000L)
        var retrySoon = false
        try {
            if (initialDelayMs > 0) Thread.sleep(initialDelayMs)
            val address = store.address
            val barometer = Barometer(this)
            if (address.isEmpty() && !barometer.available) {
                setStatus("Önce sensörü seçin (bu telefonda barometre de yok)")
                return
            }
            val parts = ArrayList<String>()
            var readOk = true
            // 1) Bluetooth termometresi (seçildiyse)
            if (address.isNotEmpty()) {
                try {
                    val reading = BleReader(this).readOnce(address)
                    store.enqueue(toJson(reading), Store.QUEUE_INDOOR)
                    parts += format(reading)
                } catch (e: IOException) {
                    parts += "Termometre okunamadı: ${e.message}"
                    readOk = false
                } catch (e: SecurityException) {
                    parts += "Bluetooth izni eksik"
                    readOk = false
                }
            }
            // 2) Telefonun barometresi (varsa) → Balkon basıncı
            if (barometer.available) {
                try {
                    val p = barometer.readOnce()
                    store.enqueue(pressureJson(p), Store.QUEUE_PRESSURE)
                    val text = String.format(Locale.US, "basınç %.1f hPa (ham)", p.pressureHpa)
                    store.pressureStatus = "${LocalTime.now().format(CLOCK)} · $text"
                    parts += text
                } catch (e: IOException) {
                    parts += "Basınç okunamadı: ${e.message}"
                    readOk = false
                }
            }
            val sendParts = ArrayList<String>()
            if (store.pending(Store.QUEUE_INDOOR) > 0) sendParts += "termometre " + flush(Store.QUEUE_INDOOR, store.url)
            if (store.pending(Store.QUEUE_PRESSURE) > 0) {
                sendParts += "basınç " + flush(Store.QUEUE_PRESSURE, PressureMath.pressureUrl(store.url))
            }
            val sendText = if (sendParts.isEmpty()) "gönderilecek veri yok" else sendParts.joinToString(", ")
            // Okuma ya da gönderim başarısızsa 30 dakika beklemeden birkaç kez daha dene.
            retrySoon = !readOk || store.pendingCount > 0
            setStatus("${LocalTime.now().format(CLOCK)} · ${parts.joinToString(" · ")} — $sendText")
        } catch (e: Exception) {
            retrySoon = true
            setStatus("Hata: ${e.message}")
        } finally {
            scheduleNext(retrySoon)
            if (wakeLock.isHeld) wakeLock.release()
        }
    }

    /** Bir kuyruktaki ölçümleri sırayla gönderir; ilk başarısızlıkta durur. */
    private fun flush(key: String, url: String): String {
        if (store.pending(key) == 0) return "gönderilecek veri yok"
        var sent = 0
        while (true) {
            val item = store.peek(key) ?: break
            val code = try {
                Uploader.post(url, store.token, item.toString())
            } catch (e: IOException) {
                return "gönderilemedi (${e.message ?: "ağ hatası"}); bekleyen: ${store.pending(key)}"
            }
            when {
                code in 200..299 -> { store.dropFirst(key); sent++ }
                code == 400 -> store.dropFirst(key) // sunucu bu ölçümü reddetti; tekrar denemenin anlamı yok
                code == 401 -> return "anahtar reddedildi (401); bekleyen: ${store.pending(key)}"
                code == 404 -> return "sunucuda kapalı (404); bekleyen: ${store.pending(key)}"
                else -> return "sunucu hatası ($code); bekleyen: ${store.pending(key)}"
            }
        }
        return if (sent > 0) "gönderildi" else "gönderilecek veri yok"
    }

    private fun pressureJson(p: PressureReading): JSONObject = JSONObject().apply {
        put("pressure_hpa", Math.round(p.pressureHpa * 100.0) / 100.0)
        put("sample_count", p.sampleCount)
        put("observed_at_utc", Instant.now().toString())
    }

    private fun toJson(r: Reading): JSONObject = JSONObject().apply {
        put("temperature_c", r.temperatureC)
        put("humidity_percent", r.humidityPercent)
        r.batteryPercent?.let { put("battery_percent", it) }
        r.batteryMv?.let { put("battery_mv", it) }
        put("observed_at_utc", Instant.now().toString())
    }

    private fun format(r: Reading): String {
        val battery = r.batteryPercent?.let { " · pil %$it" } ?: ""
        return String.format(Locale.US, "%.1f °C · %%%.0f%s", r.temperatureC, r.humidityPercent, battery)
    }

    private fun setStatus(text: String) {
        store.status = text
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun scheduleNext(retrySoon: Boolean = false) {
        if (!store.running) return
        // Art arda en fazla 3 hızlı yeniden deneme; sonra normal aralığa dönülür (pil ve gürültü için).
        val streak = if (retrySoon) store.failStreak + 1 else 0
        store.failStreak = streak
        val minutes = if (retrySoon && streak <= MAX_QUICK_RETRIES) RETRY_MINUTES else store.intervalMinutes
        val alarms = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val at = System.currentTimeMillis() + minutes * 60_000L
        try {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, readIntent())
        } catch (_: Exception) {
            // Alarm kurulamazsa bir sonraki elle başlatmaya kadar durur; durum satırı bunu göstermez.
        }
    }

    private fun cancelAlarm() {
        (getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(readIntent())
    }

    private fun readIntent(): PendingIntent = PendingIntent.getService(
        this, 0,
        Intent(this, SensorService::class.java).setAction(ACTION_READ),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun goForeground(text: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Sensör köprüsü", NotificationManager.IMPORTANCE_LOW)
        )
        val notification = buildNotification(text)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 1, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Sensör köprüsü çalışıyor")
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    companion object {
        const val ACTION_READ = "com.muhsin.icsensor.READ"
        const val ACTION_BOOT = "com.muhsin.icsensor.BOOT"
        private const val BOOT_DELAY_MS = 45_000L
        private const val RETRY_MINUTES = 5
        private const val MAX_QUICK_RETRIES = 3
        const val ACTION_STOP = "com.muhsin.icsensor.STOP"
        private const val CHANNEL_ID = "sensor"
        private const val NOTIFICATION_ID = 1
        private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    }
}
