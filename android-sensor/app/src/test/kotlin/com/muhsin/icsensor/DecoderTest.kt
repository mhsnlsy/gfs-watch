package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class DecoderTest {
    private fun bytes(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }

    @Test
    fun stockNotification() {
        // 21,34 °C = 2134 = 0x0856 (LE: 56 08), nem 48 = 0x30, pil 2950 mV = 0x0B86 (LE: 86 0B)
        val r = Decoder.fromStockNotification(bytes(0x56, 0x08, 0x30, 0x86, 0x0B))
        assertNotNull(r)
        assertEquals(21.3, r!!.temperatureC, 0.0001)
        assertEquals(48.0, r.humidityPercent, 0.0001)
        assertEquals(2950, r.batteryMv)
        assertEquals(85, r.batteryPercent)
    }

    @Test
    fun stockNotificationNegativeTemperature() {
        // -3,50 °C = -350 = 0xFEA2 (LE: A2 FE)
        val r = Decoder.fromStockNotification(bytes(0xA2, 0xFE, 0x55, 0x86, 0x0B))
        assertEquals(-3.5, r!!.temperatureC, 0.0001)
    }

    @Test
    fun stockNotificationRejectsGarbage() {
        assertNull(Decoder.fromStockNotification(bytes(0x56, 0x08, 0x30)))
        assertNull(Decoder.fromStockNotification(bytes(0x56, 0x08, 0xC8, 0x86, 0x0B))) // nem 200
        assertNull(Decoder.fromStockNotification(bytes(0xFF, 0x7F, 0x30, 0x86, 0x0B))) // 327,67 °C
    }

    @Test
    fun atc1441Advertisement() {
        // mac(6) + sıcaklık 214 (BE: 00 D6) + nem 48 + pil %87 + 2950 mV (BE: 0B 86) + sayaç
        val r = Decoder.fromServiceData(bytes(1, 2, 3, 4, 5, 6, 0x00, 0xD6, 0x30, 87, 0x0B, 0x86, 9))
        assertEquals(21.4, r!!.temperatureC, 0.0001)
        assertEquals(48.0, r.humidityPercent, 0.0001)
        assertEquals(87, r.batteryPercent)
        assertEquals(2950, r.batteryMv)
    }

    @Test
    fun pvvxCustomAdvertisement() {
        // mac(6) + sıcaklık 2134 (LE: 56 08) + nem 4866 (LE: 02 13) + 2950 mV (LE: 86 0B) + pil %87 + sayaç + bayrak
        val r = Decoder.fromServiceData(bytes(6, 5, 4, 3, 2, 1, 0x56, 0x08, 0x02, 0x13, 0x86, 0x0B, 87, 7, 0))
        assertEquals(21.3, r!!.temperatureC, 0.0001)
        assertEquals(48.7, r.humidityPercent, 0.0001)
        assertEquals(87, r.batteryPercent)
        assertEquals(2950, r.batteryMv)
    }

    @Test
    fun unknownServiceDataLengthIsIgnored() {
        assertNull(Decoder.fromServiceData(bytes(1, 2, 3)))
        assertNull(Decoder.fromServiceData(ByteArray(14)))
    }

    @Test
    fun batteryPercentIsClamped() {
        assertEquals(0, Decoder.batteryPercentFromMv(1800))
        assertEquals(100, Decoder.batteryPercentFromMv(3300))
        assertEquals(50, Decoder.batteryPercentFromMv(2600))
    }
}
