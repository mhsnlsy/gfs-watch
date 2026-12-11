package com.muhsin.icsensor

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Barometre okuması: birkaç saniyelik örneklerin ortancası (hPa, telefonun kendi yüksekliğinde). */
data class PressureReading(val pressureHpa: Double, val sampleCount: Int)

/**
 * Telefonun basınç sensörünü (Sensor.TYPE_PRESSURE) okur. Sensör yoksa [available] false döner;
 * uygulama o zaman yalnızca Bluetooth termometresiyle çalışır.
 */
class Barometer(context: Context) {
    private val manager = context.applicationContext.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val sensor: Sensor? = manager.getDefaultSensor(Sensor.TYPE_PRESSURE)

    val available: Boolean get() = sensor != null
    val sensorName: String get() = sensor?.let { "${it.vendor} ${it.name}".trim() } ?: ""

    /** Yaklaşık [durationMs] boyunca örnek toplar; hiç örnek gelmezse IOException atar. Ana iş parçacığında çağrılmamalı. */
    fun readOnce(durationMs: Long = 5000L): PressureReading {
        val s = sensor ?: throw IOException("bu telefonda barometre yok")
        val values = ArrayList<Double>()
        val enough = CountDownLatch(1)
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                val v = event.values.firstOrNull()?.toDouble() ?: return
                synchronized(values) {
                    if (PressureMath.plausible(v)) values += v
                    if (values.size >= MAX_SAMPLES) enough.countDown()
                }
            }
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
        }
        val thread = HandlerThread("barometer").apply { start() }
        try {
            if (!manager.registerListener(listener, s, SensorManager.SENSOR_DELAY_NORMAL, Handler(thread.looper))) {
                throw IOException("barometre başlatılamadı")
            }
            enough.await(durationMs, TimeUnit.MILLISECONDS)
        } finally {
            manager.unregisterListener(listener)
            thread.quitSafely()
        }
        val copy = synchronized(values) { values.toList() }
        val median = PressureMath.median(copy) ?: throw IOException("barometre veri vermedi")
        return PressureReading(median, copy.size)
    }

    companion object {
        private const val MAX_SAMPLES = 25
    }
}

/** Android'den bağımsız, birim testli yardımcılar. */
object PressureMath {
    fun plausible(hpa: Double): Boolean = hpa.isFinite() && hpa in 800.0..1100.0

    fun median(values: List<Double>): Double? {
        if (values.isEmpty()) return null
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2.0
    }

    /** İç sensör adresinden basınç adresini türetir: …/api/indoor/ingest → …/api/pressure/ingest */
    fun pressureUrl(indoorUrl: String): String {
        val base = indoorUrl.trim()
        val at = base.indexOf("/api/")
        return if (at >= 0) base.substring(0, at) + "/api/pressure/ingest" else base.trimEnd('/') + "/api/pressure/ingest"
    }
}
