package com.muhsin.icsensor

/** Telegram ev botu için saf yardımcılar (birim testli; Android çerçevesine dokunmaz). */
object HomeBotMath {
    /** Gönderim adresinden ("…/api/indoor/ingest") Worker'ın kök adresini çıkarır. */
    fun baseUrl(indoorUrl: String): String {
        val base = indoorUrl.trim()
        val at = base.indexOf("/api/")
        return if (at >= 0) base.substring(0, at) else base.trimEnd('/')
    }

    fun pollUrl(indoorUrl: String): String = baseUrl(indoorUrl) + "/api/home-bot/poll"

    /** Yoklama aralığı: sunucunun önerdiği süre makul aralıkta değilse 30 sn. */
    fun pollSeconds(serverValue: Int?): Int = if (serverValue != null && serverValue in 15..600) serverValue else 30

    /** Bekleyen sunucu kodu → telefonda gösterilecek kısa durum. */
    fun pollStatus(code: Int): String = when {
        code in 200..299 -> "bağlı"
        code == 401 -> "anahtar reddedildi (401)"
        code == 404 -> "sunucuda kapalı (404)"
        else -> "sunucu hatası ($code)"
    }
}
