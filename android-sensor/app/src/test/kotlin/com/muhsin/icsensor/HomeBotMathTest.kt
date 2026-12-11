package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Test

class HomeBotMathTest {
    @Test
    fun urlsFromIngestAddress() {
        val ingest = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/indoor/ingest"
        assertEquals("https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/home-bot/poll", HomeBotMath.pollUrl(ingest))
        assertEquals(
            "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/home-bot/photo?id=a-b%2Bc",
            HomeBotMath.photoUrl(ingest, "a-b+c")
        )
        assertEquals("https://x.dev/api/home-bot/poll", HomeBotMath.pollUrl(" https://x.dev/ "))
    }

    @Test
    fun jpegOrientation() {
        assertEquals(90, HomeBotMath.jpegOrientation(90, front = false, extraRotation = 0))
        assertEquals(180, HomeBotMath.jpegOrientation(90, front = false, extraRotation = 90))
        assertEquals(0, HomeBotMath.jpegOrientation(90, front = false, extraRotation = 270))
        assertEquals(270, HomeBotMath.jpegOrientation(270, front = true, extraRotation = 0))
        assertEquals(180, HomeBotMath.jpegOrientation(270, front = true, extraRotation = 90))
    }

    @Test
    fun rotationCycle() {
        assertEquals(90, HomeBotMath.nextRotation(0))
        assertEquals(180, HomeBotMath.nextRotation(90))
        assertEquals(270, HomeBotMath.nextRotation(180))
        assertEquals(0, HomeBotMath.nextRotation(270))
    }

    @Test
    fun pollSecondsAndStatus() {
        assertEquals(30, HomeBotMath.pollSeconds(null))
        assertEquals(30, HomeBotMath.pollSeconds(1))
        assertEquals(45, HomeBotMath.pollSeconds(45))
        assertEquals("bağlı", HomeBotMath.pollStatus(200))
        assertEquals("anahtar reddedildi (401)", HomeBotMath.pollStatus(401))
        assertEquals("sunucuda kapalı (404)", HomeBotMath.pollStatus(404))
    }
}
