package com.muhsin.icsensor

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** Ayarlar, son durum ve gönderilemeyen ölçümlerin kuyruğu (SharedPreferences). */
class Store(context: Context) {
    val prefs: SharedPreferences = context.applicationContext.getSharedPreferences("ic_sensor", Context.MODE_PRIVATE)

    var url: String
        get() = prefs.getString("url", DEFAULT_URL) ?: DEFAULT_URL
        set(v) = prefs.edit().putString("url", v).apply()
    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(v) = prefs.edit().putString("token", v).apply()
    var address: String
        get() = prefs.getString("address", "") ?: ""
        set(v) = prefs.edit().putString("address", v).apply()
    var deviceName: String
        get() = prefs.getString("device_name", "") ?: ""
        set(v) = prefs.edit().putString("device_name", v).apply()
    var intervalMinutes: Int
        get() = prefs.getInt("interval_min", 30)
        set(v) = prefs.edit().putInt("interval_min", v).apply()
    var running: Boolean
        get() = prefs.getBoolean("running", false)
        set(v) = prefs.edit().putBoolean("running", v).apply()
    /** Art arda başarısız tur sayısı (hızlı yeniden denemeyi sınırlamak için). */
    var failStreak: Int
        get() = prefs.getInt("fail_streak", 0)
        set(v) = prefs.edit().putInt("fail_streak", v).apply()
    var status: String
        get() = prefs.getString("status", "Henüz ölçüm yok") ?: "Henüz ölçüm yok"
        set(v) = prefs.edit().putString("status", v).apply()

    /** Son barometre okuması (ekranda göstermek için). */
    var pressureStatus: String
        get() = prefs.getString("pressure_status", "") ?: ""
        set(v) = prefs.edit().putString("pressure_status", v).apply()

    /** Sesli sabah bülteni ayarları (basınç gönderiminden bağımsız). */
    var bulletinEnabled: Boolean
        get() = prefs.getBoolean("bulletin_enabled", true)
        set(v) = prefs.edit().putBoolean("bulletin_enabled", v).apply()
    var bulletinHour: Int
        get() = prefs.getInt("bulletin_hour", 8)
        set(v) = prefs.edit().putInt("bulletin_hour", v).apply()
    var bulletinMinute: Int
        get() = prefs.getInt("bulletin_minute", 0)
        set(v) = prefs.edit().putInt("bulletin_minute", v).apply()
    var bulletinStatus: String
        get() = prefs.getString("bulletin_status", "") ?: ""
        set(v) = prefs.edit().putString("bulletin_status", v).apply()
    /** Bir sonraki çalma zamanı (epoch ms); 0 = kapalı. */
    var bulletinNext: Long
        get() = prefs.getLong("bulletin_next", 0L)
        set(v) = prefs.edit().putLong("bulletin_next", v).apply()
    /** Oynatma hızı (ses perdesi korunur). */
    var bulletinSpeed: Float
        get() = prefs.getFloat("bulletin_speed", 1.0f)
        set(v) = prefs.edit().putFloat("bulletin_speed", v).apply()
    /** Seçili ses "motor|ses adı"; boşsa en iyi Türkçe ses kendiliğinden seçilir. */
    var bulletinVoice: String
        get() = prefs.getString("bulletin_voice", "") ?: ""
        set(v) = prefs.edit().putString("bulletin_voice", v).apply()
    var bulletinVoiceLabel: String
        get() = prefs.getString("bulletin_voice_label", "") ?: ""
        set(v) = prefs.edit().putString("bulletin_voice_label", v).apply()

    /** Telegram ev botu: 30 sn'de bir yoklama (elektrik bilgisi). */
    var homeBotEnabled: Boolean
        get() = prefs.getBoolean("home_bot_enabled", true)
        set(v) = prefs.edit().putBoolean("home_bot_enabled", v).apply()
    /** Son yoklamanın kısa durumu (ekranda gösterilir). */
    var botStatus: String
        get() = prefs.getString("bot_status", "") ?: ""
        set(v) = prefs.edit().putString("bot_status", v).apply()

    /** Evin yerel yapay zekâsı (HomeAi): Telegram soruları, İspanyolca sohbet, doğal dilli bülten. */
    var aiEnabled: Boolean
        get() = prefs.getBoolean("ai_enabled", false)
        set(v) = prefs.edit().putBoolean("ai_enabled", v).apply()
    var aiBulletin: Boolean
        get() = prefs.getBoolean("ai_bulletin", true)
        set(v) = prefs.edit().putBoolean("ai_bulletin", v).apply()
    var aiModelVerified: Boolean
        get() = prefs.getBoolean("ai_model_verified", false)
        set(v) = prefs.edit().putBoolean("ai_model_verified", v).apply()
    var aiDownloadId: Long
        get() = prefs.getLong("ai_download_id", 0L)
        set(v) = prefs.edit().putLong("ai_download_id", v).apply()
    var aiStatus: String
        get() = prefs.getString("ai_status", "") ?: ""
        set(v) = prefs.edit().putString("ai_status", v).apply()
    /** Son cevaplanan sorunun özeti (hız dahil; soru ya da cevap metni tutulmaz). */
    var aiLast: String
        get() = prefs.getString("ai_last", "") ?: ""
        set(v) = prefs.edit().putString("ai_last", v).apply()
    /** Sunucunun gönderdiği soru istemi (önbelleği ısıtmak için). */
    var aiAskSystem: String
        get() = prefs.getString("ai_ask_system", "") ?: ""
        set(v) = prefs.edit().putString("ai_ask_system", v).apply()
    var aiBulletinText: String
        get() = prefs.getString("ai_bulletin_text", "") ?: ""
        set(v) = prefs.edit().putString("ai_bulletin_text", v).apply()
    var aiBulletinAt: Long
        get() = prefs.getLong("ai_bulletin_at", 0L)
        set(v) = prefs.edit().putLong("ai_bulletin_at", v).apply()
    /** Hangi bülten zamanı için hazırlık yapıldı (aynı sabah iki kez yazılmasın). */
    var aiBulletinFor: Long
        get() = prefs.getLong("ai_bulletin_for", 0L)
        set(v) = prefs.edit().putLong("ai_bulletin_for", v).apply()
    var aiBulletinStatus: String
        get() = prefs.getString("ai_bulletin_status", "") ?: ""
        set(v) = prefs.edit().putString("ai_bulletin_status", v).apply()

    /** Son uydu testinin ekranda gösterilen sonucu. */
    var gnssResult: String
        get() = prefs.getString("gnss_result", "") ?: ""
        set(v) = prefs.edit().putString("gnss_result", v).apply()

    private fun readQueue(key: String): JSONArray =
        try { JSONArray(prefs.getString(key, "[]")) } catch (_: Exception) { JSONArray() }

    /** Bekleyen termometre + basınç ölçümlerinin toplamı. */
    val pendingCount: Int get() = readQueue(QUEUE_INDOOR).length() + readQueue(QUEUE_PRESSURE).length()

    fun pending(key: String): Int = readQueue(key).length()

    /** Kuyruğa ekler; her kuyrukta en fazla 48 ölçüm (yaklaşık 1 gün) tutulur, en eskiler düşer. */
    @Synchronized
    fun enqueue(item: JSONObject, key: String = QUEUE_INDOOR) {
        val old = readQueue(key)
        val out = JSONArray()
        val start = maxOf(0, old.length() - 47)
        for (i in start until old.length()) out.put(old.get(i))
        out.put(item)
        prefs.edit().putString(key, out.toString()).apply()
    }

    @Synchronized
    fun peek(key: String = QUEUE_INDOOR): JSONObject? = readQueue(key).optJSONObject(0)

    @Synchronized
    fun dropFirst(key: String = QUEUE_INDOOR) {
        val old = readQueue(key)
        val out = JSONArray()
        for (i in 1 until old.length()) out.put(old.get(i))
        prefs.edit().putString(key, out.toString()).apply()
    }

    companion object {
        const val DEFAULT_URL = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/indoor/ingest"
        /** Eski sürümle aynı anahtar: güncellemede bekleyen termometre ölçümleri kaybolmaz. */
        const val QUEUE_INDOOR = "queue"
        const val QUEUE_PRESSURE = "pressure_queue"
    }
}
