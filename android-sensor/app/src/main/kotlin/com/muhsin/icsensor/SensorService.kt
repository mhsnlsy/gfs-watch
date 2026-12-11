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
 * Ön plan servisi: her ~30 dakikada bir sensörü okur ve siteye gönderir.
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
        executor.execute { cycle() }
        return START_STICKY
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }

    private fun cycle() {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:cycle")
        wakeLock.acquire(3 * 60 * 1000L)
        try {
            val address = store.address
            if (address.isEmpty()) {
                setStatus("Önce sensörü seçin")
                return
            }
            var readText: String
            try {
                val reading = BleReader(this).readOnce(address)
                store.enqueue(toJson(reading))
                readText = format(reading)
            } catch (e: IOException) {
                readText = "Okunamadı: ${e.message}"
            } catch (e: SecurityException) {
                readText = "Bluetooth izni eksik"
            }
            val sendText = flush()
            setStatus("${LocalTime.now().format(CLOCK)} · $readText — $sendText")
        } catch (e: Exception) {
            setStatus("Hata: ${e.message}")
        } finally {
            scheduleNext()
            if (wakeLock.isHeld) wakeLock.release()
        }
    }

    /** Kuyruktaki ölçümleri sırayla gönderir; ilk başarısızlıkta durur. */
    private fun flush(): String {
        if (store.pendingCount == 0) return "gönderilecek veri yok"
        var sent = 0
        while (true) {
            val item = store.peek() ?: break
            val code = try {
                Uploader.post(store.url, store.token, item.toString())
            } catch (e: IOException) {
                return "gönderilemedi (${e.message ?: "ağ hatası"}); bekleyen: ${store.pendingCount}"
            }
            when {
                code in 200..299 -> { store.dropFirst(); sent++ }
                code == 400 -> store.dropFirst() // sunucu bu ölçümü reddetti; tekrar denemenin anlamı yok
                code == 401 -> return "anahtar reddedildi (401); bekleyen: ${store.pendingCount}"
                code == 404 -> return "sunucuda iç sensör kapalı (404); bekleyen: ${store.pendingCount}"
                else -> return "sunucu hatası ($code); bekleyen: ${store.pendingCount}"
            }
        }
        return if (sent > 0) "gönderildi" else "gönderilecek veri yok"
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

    private fun scheduleNext() {
        if (!store.running) return
        val alarms = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val at = System.currentTimeMillis() + store.intervalMinutes * 60_000L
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
            .setContentTitle("İç sensör köprüsü çalışıyor")
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    companion object {
        const val ACTION_READ = "com.muhsin.icsensor.READ"
        const val ACTION_STOP = "com.muhsin.icsensor.STOP"
        private const val CHANNEL_ID = "sensor"
        private const val NOTIFICATION_ID = 1
        private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    }
}
