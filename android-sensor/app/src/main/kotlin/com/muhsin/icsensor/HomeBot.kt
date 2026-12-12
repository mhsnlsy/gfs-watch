package com.muhsin.icsensor

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import org.json.JSONObject
import java.io.IOException
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Telegram ev botunun telefon tarafı: ~30 sn'de bir sunucuyu yoklar (şarj durumu + pil = elektrik bilgisi).
 * Kamera kullanılmaz.
 */
class HomeBot(private val context: Context, private val store: Store) {

    data class Battery(val percent: Int?, val charging: Boolean, val plug: String)

    fun battery(): Battery {
        val intent: Intent? = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val plugged = intent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        val percent = if (level >= 0 && scale > 0) Math.round(level * 100f / scale) else null
        val plug = when (plugged) {
            BatteryManager.BATTERY_PLUGGED_AC -> "ac"
            BatteryManager.BATTERY_PLUGGED_USB -> "usb"
            BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
            0 -> "none"
            else -> "other"
        }
        return Battery(percent, plugged != 0, plug)
    }

    /** Bir yoklama turu. Dönüş: bir sonraki yoklamaya kadar saniye. */
    fun pollOnce(): Int {
        val token = store.token
        if (token.isEmpty() || !store.url.startsWith("https://")) {
            store.botStatus = "${now()} · gönderim anahtarı/adresi eksik"
            return 300
        }
        val b = battery()
        val body = JSONObject().apply {
            b.percent?.let { put("battery_percent", it) }
            put("charging", b.charging)
            put("plug", b.plug)
            put("app_version", BuildInfo.VERSION)
        }
        val (code, text) = try {
            Uploader.postForBody(HomeBotMath.pollUrl(store.url), token, body.toString())
        } catch (e: IOException) {
            store.botStatus = "${now()} · bağlanılamadı (${e.message ?: "ağ hatası"})"
            return 60
        }
        if (code !in 200..299) {
            store.botStatus = "${now()} · ${HomeBotMath.pollStatus(code)}"
            return if (code == 401 || code == 404) 300 else 60
        }
        val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
        val next = HomeBotMath.pollSeconds(if (json.has("poll_seconds")) json.optInt("poll_seconds") else null)
        store.botStatus = "${now()} · bağlı" + (if (b.charging) ", şarjda" else ", şarjda değil")
        return next
    }

    private fun now(): String = LocalTime.now().format(CLOCK)

    companion object {
        private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss")
    }
}

object BuildInfo {
    const val VERSION = "1.5.1"
}
