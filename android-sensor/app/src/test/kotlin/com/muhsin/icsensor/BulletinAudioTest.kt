package com.muhsin.icsensor

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class BulletinAudioTest {
    @Test
    fun speedStepsStayInRange() {
        assertEquals(1.15f, BulletinAudio.stepSpeed(1.0f, 1), 1e-6f)
        assertEquals(0.85f, BulletinAudio.stepSpeed(1.0f, -1), 1e-6f)
        assertEquals(2.0f, BulletinAudio.stepSpeed(2.0f, 1), 1e-6f)
        assertEquals(0.75f, BulletinAudio.stepSpeed(0.75f, -1), 1e-6f)
        // Listede olmayan eski değer en yakın basamağa oturur.
        assertEquals(1.15f, BulletinAudio.stepSpeed(0.95f, 1), 1e-6f)
    }

    @Test
    fun labels() {
        assertEquals("1×", BulletinAudio.speedLabel(1.0f))
        assertEquals("1,15×", BulletinAudio.speedLabel(1.15f))
        assertEquals("0,75×", BulletinAudio.speedLabel(0.75f))
        assertEquals("1,5×", BulletinAudio.speedLabel(1.5f))
        assertEquals("0:00", BulletinAudio.timeLabel(0))
        assertEquals("1:05", BulletinAudio.timeLabel(65_000))
        assertEquals("2:10", BulletinAudio.timeLabel(129_600))
    }

    private fun voice(name: String, quality: Int, network: Boolean, engine: String = "com.google.android.tts",
                      language: String = "tr", installed: Boolean = true) =
        BulletinAudio.VoiceInfo(engine, "Google", name, language, quality, network, installed)

    @Test
    fun bestPrefersNaturalTurkishVoice() {
        val local = voice("tr-tr-x-cfs-local", 400, false)
        val network = voice("tr-tr-x-cfs-network", 400, true)
        val samsung = voice("tur_TUR_f00", 400, false, engine = "com.samsung.SMT")
        val english = voice("en-us-x-sfg-network", 500, true, language = "en")
        val missing = voice("tr-tr-x-ama-local", 500, false, installed = false)
        val all = listOf(samsung, local, network, english, missing)
        assertEquals(network, BulletinAudio.best(all, online = true))
        assertEquals(local, BulletinAudio.best(all, online = false))
        assertEquals(local, BulletinAudio.bestLocal(all))
        assertNull(BulletinAudio.best(listOf(english, missing), online = true))
    }

    private fun wav(samples: ShortArray, rate: Int = 24000): ByteArray {
        val data = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        samples.forEach { data.putShort(it) }
        val body = data.array()
        val out = ByteBuffer.allocate(44 + body.size).order(ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray()); out.putInt(36 + body.size); out.put("WAVE".toByteArray())
        out.put("fmt ".toByteArray()); out.putInt(16); out.putShort(1); out.putShort(1)
        out.putInt(rate); out.putInt(rate * 2); out.putShort(2); out.putShort(16)
        out.put("data".toByteArray()); out.putInt(body.size); out.put(body)
        return out.array()
    }

    @Test
    fun mergeWavConcatenatesPcm() {
        val merged = BulletinAudio.mergeWav(listOf(wav(shortArrayOf(1, 2)), wav(shortArrayOf(3))))
        val (fmt, data) = BulletinAudio.readWav(merged)
        assertEquals(16, fmt.size)
        assertArrayEquals(byteArrayOf(1, 0, 2, 0, 3, 0), data)
        val riffSize = ByteBuffer.wrap(merged, 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
        assertEquals(merged.size - 8, riffSize)
    }

    @Test
    fun mergeWavRejectsDifferentFormats() {
        var failed = false
        try {
            BulletinAudio.mergeWav(listOf(wav(shortArrayOf(1)), wav(shortArrayOf(2), rate = 16000)))
        } catch (_: IllegalArgumentException) {
            failed = true
        }
        assertTrue(failed)
    }

    @Test
    fun readWavToleratesStreamingHeader() {
        val bytes = wav(shortArrayOf(5, 6))
        // Akış halinde yazılmış dosya: data boyutu 0 bırakılmış.
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).putInt(40, 0)
        assertArrayEquals(byteArrayOf(5, 0, 6, 0), BulletinAudio.readWav(bytes).second)
    }
}
