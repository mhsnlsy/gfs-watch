package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PressureMathTest {
    @Test
    fun medianOddEvenEmpty() {
        assertEquals(996.4, PressureMath.median(listOf(996.5, 996.3, 996.4))!!, 1e-9)
        assertEquals(996.45, PressureMath.median(listOf(996.5, 996.3, 996.4, 996.6))!!, 1e-9)
        assertNull(PressureMath.median(emptyList()))
    }

    @Test
    fun medianIgnoresSingleSpike() {
        assertEquals(996.4, PressureMath.median(listOf(996.4, 996.4, 1050.0, 996.3, 996.5))!!, 1e-9)
    }

    @Test
    fun plausibleRange() {
        assertTrue(PressureMath.plausible(996.0))
        assertFalse(PressureMath.plausible(0.0))
        assertFalse(PressureMath.plausible(Double.NaN))
        assertFalse(PressureMath.plausible(1500.0))
    }

    @Test
    fun pressureUrlFromIndoorUrl() {
        assertEquals(
            "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/pressure/ingest",
            PressureMath.pressureUrl("https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/indoor/ingest")
        )
        assertEquals("https://example.com/api/pressure/ingest", PressureMath.pressureUrl("https://example.com/"))
    }
}
