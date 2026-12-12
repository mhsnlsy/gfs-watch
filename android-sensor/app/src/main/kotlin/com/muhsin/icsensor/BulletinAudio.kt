package com.muhsin.icsensor

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale

/** Bülten oynatıcısının Android'e bağlı olmayan yardımcıları (birim testlerle sınanır). */
object BulletinAudio {
    /** Oynatıcının hız basamakları; ses perdesi korunur. */
    val SPEEDS = floatArrayOf(0.75f, 0.85f, 1.0f, 1.15f, 1.3f, 1.5f, 1.75f, 2.0f)

    /** Bir basamak hızlandırır (+1) ya da yavaşlatır (−1); listede olmayan değer en yakına oturur. */
    fun stepSpeed(current: Float, direction: Int): Float {
        var index = 0
        for (i in SPEEDS.indices) if (Math.abs(SPEEDS[i] - current) < Math.abs(SPEEDS[index] - current)) index = i
        return SPEEDS[(index + direction).coerceIn(0, SPEEDS.lastIndex)]
    }

    fun clampSpeed(value: Float): Float = value.coerceIn(SPEEDS.first(), SPEEDS.last())

    /** "1,25×" biçiminde. */
    fun speedLabel(speed: Float): String {
        val text = String.format(Locale.US, "%.2f", speed).trimEnd('0').trimEnd('.')
        return text.replace('.', ',') + "×"
    }

    /** "1:05" biçiminde süre. */
    fun timeLabel(millis: Int): String {
        val seconds = (millis.coerceAtLeast(0) + 500) / 1000
        return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
    }

    /** Ses motorunun bildirdiği bir sesin özeti. */
    data class VoiceInfo(
        val engine: String,
        val engineLabel: String,
        val name: String,
        val language: String,
        val quality: Int,
        val network: Boolean,
        val installed: Boolean
    ) {
        val id: String get() = "$engine|$name"
    }

    /**
     * Otomatik seçim puanı: yalnız Türkçe ve kurulu sesler; önce kalite, sonra internetli (daha doğal)
     * sesler, eşitlikte Google motoru.
     */
    fun score(voice: VoiceInfo, online: Boolean): Int {
        if (voice.language != "tr" || !voice.installed) return Int.MIN_VALUE
        if (voice.network && !online) return Int.MIN_VALUE
        var s = voice.quality
        if (voice.network) s += 60
        if (voice.engine == "com.google.android.tts") s += 20
        return s
    }

    fun best(voices: List<VoiceInfo>, online: Boolean): VoiceInfo? =
        voices.filter { score(it, online) != Int.MIN_VALUE }.maxByOrNull { score(it, online) }

    /** Kurulu, internet gerektirmeyen en iyi ses (internetli ses başarısız olursa yedek). */
    fun bestLocal(voices: List<VoiceInfo>): VoiceInfo? = best(voices.filter { !it.network }, online = false)

    /** Listede gösterilecek kısa açıklama. */
    fun describe(voice: VoiceInfo, index: Int?): String {
        val quality = when {
            voice.quality >= 500 -> "çok yüksek kalite"
            voice.quality >= 400 -> "yüksek kalite"
            voice.quality >= 300 -> "normal kalite"
            else -> "düşük kalite"
        }
        val where = if (voice.network) "internetle, daha doğal" else "telefonda"
        val number = if (index == null) "" else " · Ses ${index + 1}"
        return "${voice.engineLabel}$number · $quality · $where"
    }

    /**
     * Aynı biçimdeki WAV dosyalarını tek dosyada birleştirir; biçimler farklıysa ya da dosya bozuksa
     * IllegalArgumentException atar (o zaman doğrudan okumaya dönülür).
     */
    fun mergeWav(parts: List<ByteArray>): ByteArray {
        require(parts.isNotEmpty()) { "parça yok" }
        var format: ByteArray? = null
        val pcm = ByteArrayOutputStream()
        for (part in parts) {
            val (fmt, data) = readWav(part)
            if (format == null) format = fmt else require(format.contentEquals(fmt)) { "farklı ses biçimi" }
            pcm.write(data)
        }
        val fmt = format!!
        val body = pcm.toByteArray()
        val out = ByteBuffer.allocate(12 + 8 + fmt.size + 8 + body.size).order(ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray(Charsets.US_ASCII))
        out.putInt(4 + 8 + fmt.size + 8 + body.size)
        out.put("WAVE".toByteArray(Charsets.US_ASCII))
        out.put("fmt ".toByteArray(Charsets.US_ASCII))
        out.putInt(fmt.size)
        out.put(fmt)
        out.put("data".toByteArray(Charsets.US_ASCII))
        out.putInt(body.size)
        out.put(body)
        return out.array()
    }

    /** "fmt " ve "data" bölümlerini döndürür. */
    fun readWav(bytes: ByteArray): Pair<ByteArray, ByteArray> {
        require(bytes.size >= 12 && String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
            String(bytes, 8, 4, Charsets.US_ASCII) == "WAVE") { "WAV değil" }
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        var offset = 12
        var fmt: ByteArray? = null
        var data: ByteArray? = null
        while (offset + 8 <= bytes.size) {
            val id = String(bytes, offset, 4, Charsets.US_ASCII)
            var size = buffer.getInt(offset + 4)
            val start = offset + 8
            // Akış halinde yazılan dosyalarda boyut 0 ya da taşmış olabilir: dosya sonuna kadar al.
            if (size < 0 || start + size > bytes.size || (id == "data" && size == 0)) size = bytes.size - start
            when (id) {
                "fmt " -> fmt = bytes.copyOfRange(start, start + size)
                "data" -> data = bytes.copyOfRange(start, start + size)
            }
            offset = start + size + (size and 1)
        }
        require(fmt != null && data != null) { "WAV bölümü eksik" }
        return fmt to data
    }
}
