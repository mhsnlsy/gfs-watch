package com.muhsin.icsensor

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
    // Telegram ev botu yoklaması ayrı iş parçacığında: uzun Bluetooth okuması fotoğrafı geciktirmesin.
    private val pollExecutor = Executors.newSingleThreadExecutor()
    private lateinit var store: Store
    // Bu süreçte startForeground çağrıldı mı (alarm turlarında tekrar çağırmamak için).
    private var foregroundActive = false

    override fun onCreate() {
        super.onCreate()
        store = Store(this)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            store.running = false
            cancelAlarm()
            foregroundActive = false
            cameraForeground = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        // Alarm turlarında (30 dk ölçüm, 30 sn yoklama) servis zaten ön plandaysa tekrar startForeground
        // çağrılmaz: Android arka plandan yapılan bu çağrıda kamera yetkisini düşürebilir.
        val fromAlarm = intent?.getBooleanExtra(EXTRA_FROM_ALARM, false) == true
        if (!(fromAlarm && foregroundActive)) {
            try {
                goForeground(store.status)
            } catch (e: Exception) {
                store.status = "Servis başlatılamadı: ${e.message}"
                store.running = false
                stopSelf()
                return START_NOT_STICKY
            }
        }
        store.running = true
        when (intent?.action) {
            ACTION_POLL -> pollExecutor.execute { pollCycle() }
            ACTION_REFRESH -> pollExecutor.execute { pollCycle() }
            else -> {
                // Açılışta Bluetooth ve ağ henüz hazır olmayabilir; ilk okuma kısa süre bekletilir.
                val boot = intent?.action == ACTION_BOOT
                executor.execute { cycle(if (boot) BOOT_DELAY_MS else 0L) }
                if (fromAlarm) schedulePoll(POLL_FALLBACK_SECONDS) // yoklama zinciri kopmuşsa yeniden başlar
                else if (boot) schedulePoll((BOOT_DELAY_MS / 1000).toInt())
                else pollExecutor.execute { pollCycle() }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        executor.shutdown()
        pollExecutor.shutdown()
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

    /** Telegram ev botu yoklaması: şarj durumu gönderilir, fotoğraf isteği varsa karşılanır. */
    private fun pollCycle() {
        if (!store.running || !store.homeBotEnabled) return
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:homebot")
        wakeLock.acquire(2 * 60 * 1000L)
        var next = POLL_FALLBACK_SECONDS
        try {
            next = HomeBot(this, store).pollOnce()
        } catch (e: Exception) {
            store.botStatus = "Hata: ${e.message}"
        } finally {
            schedulePoll(next)
            if (wakeLock.isHeld) wakeLock.release()
        }
    }

    private fun schedulePoll(seconds: Int) {
        if (!store.running || !store.homeBotEnabled) return
        val alarms = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val at = System.currentTimeMillis() + seconds * 1000L
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pollIntent())
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pollIntent())
            }
        } catch (_: Exception) {
            try { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pollIntent()) } catch (_: Exception) {}
        }
    }

    private fun pollIntent(): PendingIntent = PendingIntent.getService(
        this, 2,
        Intent(this, SensorService::class.java).setAction(ACTION_POLL).putExtra(EXTRA_FROM_ALARM, true),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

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
        val alarms = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarms.cancel(readIntent())
        alarms.cancel(pollIntent())
    }

    private fun readIntent(): PendingIntent = PendingIntent.getService(
        this, 0,
        Intent(this, SensorService::class.java).setAction(ACTION_READ).putExtra(EXTRA_FROM_ALARM, true),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun goForeground(text: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Sensör köprüsü", NotificationManager.IMPORTANCE_LOW)
        )
        val notification = buildNotification(text)
        // Kamera izni varsa servis "kamera" türünü de taşır: Telegram'dan istenen fotoğraf arka planda çekilebilsin.
        // Android izin vermezse (ör. açılışta arka plandan başlatma) yalnızca Bluetooth/ağ türüyle sürer.
        val cameraAllowed = store.homeBotEnabled &&
            checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (Build.VERSION.SDK_INT >= 30 && cameraAllowed) {
            try {
                startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
                foregroundActive = true
                cameraForeground = true
                return
            } catch (_: Exception) {
                // aşağıda kamerasız denenir
            }
        }
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        foregroundActive = true
        cameraForeground = false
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
        const val ACTION_POLL = "com.muhsin.icsensor.POLL"
        /** Ön plan türünü (kamera izni sonrası) yeniler ve hemen bir yoklama yapar; ölçüm almaz. */
        const val ACTION_REFRESH = "com.muhsin.icsensor.REFRESH"
        const val EXTRA_FROM_ALARM = "from_alarm"
        private const val POLL_FALLBACK_SECONDS = 30
        /** Servis şu an kamera türüyle ön planda mı (uygulama ekranında göstermek için). */
        @Volatile var cameraForeground = false
        private const val CHANNEL_ID = "sensor"
        private const val NOTIFICATION_ID = 1
        private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    }
}
