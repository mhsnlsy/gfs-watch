package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Test

class HomeBotMathTest {
    @Test
    fun urlsFromIngestAddress() {
        val ingest = "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/indoor/ingest"
        assertEquals("https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/home-bot/poll", HomeBotMath.pollUrl(ingest))
        assertEquals("https://x.dev/api/home-bot/poll", HomeBotMath.pollUrl(" https://x.dev/ "))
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
