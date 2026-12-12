package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GnssProbeMathTest {
    private val L1 = 1575.42e6
    private val L5 = 1176.45e6
    private val TOW = GnssProbeMath.STATE_TOW_DECODED

    @Test
    fun bandsFromFrequency() {
        assertEquals("L1", GnssProbeMath.band(null))
        assertEquals("L1", GnssProbeMath.band(L1))
        assertEquals("L1", GnssProbeMath.band(1561.098e6)) // BeiDou B1I
        assertEquals("L1", GnssProbeMath.band(1602.5625e6)) // GLONASS G1
        assertEquals("L5", GnssProbeMath.band(L5))
        assertEquals("L5", GnssProbeMath.band(1207.14e6)) // Galileo E5b
        assertEquals("L2", GnssProbeMath.band(1227.6e6))
    }

    @Test
    fun probeUrlFromIngestAddress() {
        assertEquals(
            "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/gnss/probe",
            GnssProbeMath.probeUrl("https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/indoor/ingest")
        )
    }

    /** 300 saniyelik, saniyede bir turlu sahte test. */
    private fun run(l1Adr: Int, withL5: Boolean, gapAt: Int? = null): GnssProbeMath.Tally {
        val t = GnssProbeMath.Tally()
        t.measurementStatus = GnssProbeMath.STATUS_READY
        var now = 0L
        for (i in 0 until 300) {
            now += if (gapAt == i) 10_000 else 1000
            t.epoch(now, if (withL5) 12 else 8, 0)
            for (sv in 1..8) t.measurement(GnssProbeMath.GPS, sv, L1, l1Adr, TOW, 35.0)
            if (withL5) for (sv in 1..4) t.measurement(GnssProbeMath.GALILEO, sv, L5, l1Adr, TOW, 30.0)
            t.status(14, 8, if (withL5) 4 else 0)
        }
        return t
    }

    @Test
    fun singleFrequencyNoPhase() {
        val v = GnssProbeMath.verdict(run(0, false), 300)
        assertEquals("yes", v.raw)
        assertEquals("no", v.carrierPhaseL1)
        assertEquals("no", v.dualFrequency)
        assertEquals("no", v.ionosphere)
        assertEquals("no", v.waterVapor)
        assertEquals("yes", v.continuous)
        assertTrue(v.lines.any { it.startsWith("İkinci frekans (L5/E5a): yok") })
    }

    @Test
    fun dualFrequencyWithPhase() {
        val v = GnssProbeMath.verdict(run(GnssProbeMath.ADR_VALID, true), 300)
        assertEquals("yes", v.carrierPhaseL1)
        assertEquals("yes", v.dualFrequency)
        assertEquals("yes", v.carrierPhaseL5)
        assertEquals("yes", v.ionosphere)
        assertEquals("yes", v.waterVapor)
    }

    @Test
    fun gapsMeanDutyCycling() {
        val t = run(GnssProbeMath.ADR_VALID, false, gapAt = 100)
        assertEquals(1, t.gaps)
        val v = GnssProbeMath.verdict(t, 310)
        assertEquals("no", v.continuous)
        assertEquals("no", v.waterVapor)
    }

    @Test
    fun frequentSlipsBlockWaterVapor() {
        // Telefonun 12 Aralık testine benzer: 10 fazlı uydu, 5 dakikada 144 kopma.
        val t = run(GnssProbeMath.ADR_VALID, false)
        repeat(144) { i -> t.measurement(GnssProbeMath.GPS, 1 + i % 8, L1, GnssProbeMath.ADR_VALID or GnssProbeMath.ADR_CYCLE_SLIP, TOW, 25.0) }
        val v = GnssProbeMath.verdict(t, 300)
        assertEquals("yes", v.carrierPhaseL1)
        assertEquals("no", v.waterVapor)
        assertTrue(v.lines.any { it.startsWith("Su buharı: bu konumda hesaplanamaz") })
    }

    @Test
    fun fewSatellitesIsNotUnsupported() {
        val t = GnssProbeMath.Tally()
        t.measurementStatus = GnssProbeMath.STATUS_READY
        t.status(2, 0, 0)
        val v = GnssProbeMath.verdict(t, 300)
        assertEquals("unknown", v.raw)
        assertTrue(v.lines[0].startsWith("Yalnızca 2 uydu"))
    }

    @Test
    fun noMeasurements() {
        val t = GnssProbeMath.Tally()
        t.measurementStatus = GnssProbeMath.STATUS_NOT_SUPPORTED
        val v = GnssProbeMath.verdict(t, 300)
        assertEquals("no", v.raw)
        val t2 = GnssProbeMath.Tally()
        assertEquals("unknown", GnssProbeMath.verdict(t2, 300).raw) // uydu da görülmedi
    }
}
