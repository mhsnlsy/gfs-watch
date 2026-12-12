package com.muhsin.icsensor

import android.annotation.SuppressLint
import android.content.Context
import android.location.GnssMeasurementRequest
import android.location.GnssMeasurementsEvent
import android.location.GnssNavigationMessage
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * Uydu testi: birkaç dakika boyunca telefonun ham GNSS ölçümlerini dinler ve neler verdiğini sayar
 * (ham ölçüm, L1/L5 taşıyıcı faz, ikinci frekans, kesintisiz izleme). Ölçümlerin kendisi saklanmaz,
 * yalnızca özet çıkarılır. Konum izni gerekir; ekranda açıkken çalışır.
 */
@SuppressLint("MissingPermission")
class GnssProbe(
    context: Context,
    private val durationMs: Long,
    private val onProgress: (String) -> Unit,
    private val onDone: (JSONObject, GnssProbeMath.Verdict) -> Unit
) {
    private val appContext = context.applicationContext
    private val lm = appContext.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val handler = Handler(Looper.getMainLooper())
    private val tally = GnssProbeMath.Tally()
    private var startedMs = 0L
    private var startedAt: Instant = Instant.now()
    private var fullTrackingRequested = false
    private var measurementsRegistered = false
    var running = false
        private set

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) { tally.locationFixes++ }
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
    }

    private val measurementCallback = object : GnssMeasurementsEvent.Callback() {
        override fun onGnssMeasurementsReceived(event: GnssMeasurementsEvent) {
            val list = event.measurements
            tally.epoch(SystemClock.elapsedRealtime(), list.size, event.clock.hardwareClockDiscontinuityCount)
            for (m in list) {
                val freq = if (m.hasCarrierFrequencyHz()) m.carrierFrequencyHz.toDouble() else null
                tally.measurement(m.constellationType, m.svid, freq, m.accumulatedDeltaRangeState, m.state, m.cn0DbHz)
            }
        }

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(status: Int) { tally.measurementStatus = status }
    }

    private val statusCallback = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var used = 0
            var l5 = 0
            for (i in 0 until status.satelliteCount) {
                if (status.usedInFix(i)) used++
                val f = if (status.hasCarrierFrequencyHz(i)) status.getCarrierFrequencyHz(i).toDouble() else null
                if (GnssProbeMath.band(f) == "L5") l5++
            }
            tally.status(status.satelliteCount, used, l5)
        }
    }

    private val navCallback = object : GnssNavigationMessage.Callback() {
        override fun onGnssNavigationMessageReceived(event: GnssNavigationMessage) { tally.navMessages++ }
    }

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            val elapsed = SystemClock.elapsedRealtime() - startedMs
            if (elapsed >= durationMs) { finish(); return }
            onProgress(progressLine(elapsed))
            handler.postDelayed(this, 2000)
        }
    }

    /** Konum kapalıysa false döner (test başlamaz). */
    fun start(): Boolean {
        if (running) return true
        val enabled = if (Build.VERSION.SDK_INT >= 28) lm.isLocationEnabled else lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
        if (!enabled) return false
        running = true
        startedMs = SystemClock.elapsedRealtime()
        startedAt = Instant.now()
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locationListener, Looper.getMainLooper())
        lm.registerGnssStatusCallback(statusCallback, handler)
        measurementsRegistered = if (Build.VERSION.SDK_INT >= 31) {
            // Tam izleme: telefonun pil için uyduları aralıklı izlemesini bu test boyunca kapatır.
            fullTrackingRequested = true
            val request = GnssMeasurementRequest.Builder().setFullTracking(true).build()
            lm.registerGnssMeasurementsCallback(request, appContext.mainExecutor, measurementCallback)
        } else {
            lm.registerGnssMeasurementsCallback(measurementCallback, handler)
        }
        try { lm.registerGnssNavigationMessageCallback(navCallback, handler) } catch (_: Exception) {}
        if (!measurementsRegistered) tally.measurementStatus = GnssProbeMath.STATUS_NOT_SUPPORTED
        handler.post(tick)
        return true
    }

    fun cancel() {
        if (!running) return
        running = false
        unregister()
    }

    private fun unregister() {
        handler.removeCallbacks(tick)
        try { lm.removeUpdates(locationListener) } catch (_: Exception) {}
        try { lm.unregisterGnssStatusCallback(statusCallback) } catch (_: Exception) {}
        try { lm.unregisterGnssMeasurementsCallback(measurementCallback) } catch (_: Exception) {}
        try { lm.unregisterGnssNavigationMessageCallback(navCallback) } catch (_: Exception) {}
    }

    private fun finish() {
        if (!running) return
        running = false
        unregister()
        val seconds = (SystemClock.elapsedRealtime() - startedMs) / 1000
        val verdict = GnssProbeMath.verdict(tally, seconds)
        onDone(buildJson(seconds, verdict), verdict)
    }

    private fun progressLine(elapsedMs: Long): String {
        val l1 = tally.l1()
        val l5 = tally.second()
        val remaining = (durationMs - elapsedMs).coerceAtLeast(0) / 1000
        return "Kalan ${GnssProbeMath.clock(remaining)} · görülen uydu ${tally.statusSeenMax} · ölçüm turu ${tally.epochs}\n" +
            "L1: ${l1.sats.size} uydu, faz geçerli %${GnssProbeMath.pct(l1.adrValid, l1.measurements)} · " +
            "L5/E5a: ${l5.sats.size} uydu" + if (l5.measurements > 0) ", faz geçerli %${GnssProbeMath.pct(l5.adrValid, l5.measurements)}" else ""
    }

    private fun capabilities(): JSONObject {
        val out = JSONObject()
        if (Build.VERSION.SDK_INT >= 31) {
            val caps = lm.gnssCapabilities
            out.put("measurements", caps.hasMeasurements())
            out.put("navigation_messages", caps.hasNavigationMessages())
            out.put("antenna_info", caps.hasAntennaInfo())
            out.put("measurement_corrections", caps.hasMeasurementCorrections())
            // Android 14+: taşıyıcı faz (ADR) yeteneği (0 bilinmiyor, 1 var, 2 yok). Eski sürümlerde yoktur.
            try {
                val adr = caps.javaClass.getMethod("hasAccumulatedDeltaRange").invoke(caps)
                out.put("accumulated_delta_range", adr)
            } catch (_: Exception) {}
        }
        return out
    }

    private fun bandJson(stats: GnssProbeMath.BandStats) = JSONObject().apply {
        put("measurements", stats.measurements)
        put("satellites", stats.sats.size)
        put("adr_valid", stats.adrValid)
        put("adr_valid_percent", GnssProbeMath.pct(stats.adrValid, stats.measurements))
        put("adr_satellites", stats.adrSats.size)
        put("cycle_slips", stats.cycleSlips)
        put("adr_resets", stats.resets)
        put("pseudorange_ok", stats.pseudorangeOk)
        GnssProbeMath.median(stats.cn0)?.let { put("median_cn0_dbhz", Math.round(it * 10) / 10.0) }
    }

    private fun buildJson(seconds: Long, v: GnssProbeMath.Verdict): JSONObject = JSONObject().apply {
        put("app_version", BuildInfo.VERSION)
        put("started_at_utc", startedAt.toString())
        put("duration_s", seconds)
        put("device", JSONObject().apply {
            put("manufacturer", Build.MANUFACTURER)
            put("model", Build.MODEL)
            put("device", Build.DEVICE)
            put("hardware", Build.HARDWARE)
            if (Build.VERSION.SDK_INT >= 31) put("soc_model", Build.SOC_MODEL)
            put("android_sdk", Build.VERSION.SDK_INT)
            if (Build.VERSION.SDK_INT >= 28) {
                lm.gnssHardwareModelName?.let { put("gnss_hardware_model", it) }
                put("gnss_year_of_hardware", lm.gnssYearOfHardware)
            }
        })
        put("capabilities", capabilities())
        put("measurement_status", tally.measurementStatus)
        put("measurements_registered", measurementsRegistered)
        put("full_tracking_requested", fullTrackingRequested)
        put("epochs", tally.epochs)
        put("empty_epochs", tally.emptyEpochs)
        put("gaps", tally.gaps)
        put("longest_gap_s", tally.longestGapMs / 1000)
        put("clock_discontinuities", tally.discontinuities)
        put("navigation_messages", tally.navMessages)
        put("location_fixes", tally.locationFixes)
        put("status_seen_max", tally.statusSeenMax)
        put("status_used_max", tally.statusUsedMax)
        put("status_l5_seen_max", tally.statusL5SeenMax)
        put("bands", JSONObject().apply { for ((band, stats) in tally.bands) put(band, bandJson(stats)) })
        put("constellations", JSONObject().apply {
            for ((name, perBand) in tally.constellations) {
                put(name, JSONObject().apply { for ((band, ids) in perBand) put(band, ids.size) })
            }
        })
        put("verdict", JSONObject().apply {
            put("raw", v.raw)
            put("carrier_phase_l1", v.carrierPhaseL1)
            put("dual_frequency", v.dualFrequency)
            put("carrier_phase_l5", v.carrierPhaseL5)
            put("continuous", v.continuous)
            put("ionosphere", v.ionosphere)
            put("water_vapor", v.waterVapor)
            put("lines", JSONArray(v.lines))
        })
    }
}
