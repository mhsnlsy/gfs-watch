package com.muhsin.icsensor

/** Bir sensör ölçümü. */
data class Reading(
    val temperatureC: Double,
    val humidityPercent: Double,
    val batteryPercent: Int?,
    val batteryMv: Int?
)

/**
 * Xiaomi LYWSD03MMC verisi çözücüleri (saf fonksiyonlar, cihaz gerektirmez).
 *
 * 1) Orijinal yazılım: GATT bildirimi, 5 bayt: sıcaklık int16 LE (x0.01 °C), nem uint8 (%), pil uint16 LE (mV).
 * 2) ATC1441 reklam biçimi (özel yazılım), servis verisi 0x181A, 13 bayt, çoğu alan big-endian.
 * 3) pvvx "custom" reklam biçimi (özel yazılım), servis verisi 0x181A, 15 bayt, little-endian.
 */
object Decoder {
    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xFF
    private fun u16le(b: ByteArray, i: Int) = u8(b, i) or (u8(b, i + 1) shl 8)
    private fun u16be(b: ByteArray, i: Int) = (u8(b, i) shl 8) or u8(b, i + 1)
    private fun s16le(b: ByteArray, i: Int) = u16le(b, i).toShort().toInt()
    private fun s16be(b: ByteArray, i: Int) = u16be(b, i).toShort().toInt()

    /** CR2032 için yaygın yaklaşım: 2100 mV = %0, 3100 mV = %100. */
    fun batteryPercentFromMv(mv: Int): Int = (((mv - 2100) * 100) / 1000).coerceIn(0, 100)

    private fun validated(temp: Double, hum: Double, percent: Int?, mv: Int?): Reading? {
        if (temp.isNaN() || temp < -40.0 || temp > 70.0) return null
        if (hum.isNaN() || hum < 0.0 || hum > 100.0) return null
        val safeMv = mv?.takeIf { it in 1000..4500 }
        val safePercent = (percent ?: safeMv?.let { batteryPercentFromMv(it) })?.takeIf { it in 0..100 }
        return Reading(Math.round(temp * 10.0) / 10.0, Math.round(hum * 10.0) / 10.0, safePercent, safeMv)
    }

    fun fromStockNotification(b: ByteArray): Reading? {
        if (b.size < 5) return null
        return validated(s16le(b, 0) / 100.0, u8(b, 2).toDouble(), null, u16le(b, 3))
    }

    fun fromAtc1441(b: ByteArray): Reading? {
        if (b.size < 13) return null
        return validated(s16be(b, 6) / 10.0, u8(b, 8).toDouble(), u8(b, 9), u16be(b, 10))
    }

    fun fromPvvxCustom(b: ByteArray): Reading? {
        if (b.size < 15) return null
        return validated(s16le(b, 6) / 100.0, u16le(b, 8) / 100.0, u8(b, 12), u16le(b, 10))
    }

    /** 0x181A servis verisini boyuna göre çözer: 13 = ATC1441, 15 = pvvx custom. */
    fun fromServiceData(b: ByteArray): Reading? = when (b.size) {
        13 -> fromAtc1441(b)
        15 -> fromPvvxCustom(b)
        else -> null
    }
}
