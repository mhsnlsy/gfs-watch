package com.muhsin.istanbulhavasi.widget

import android.content.Context
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

class WeatherWidgetWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val manager = GlanceAppWidgetManager(applicationContext)
        val ids = manager.getGlanceIds(IstanbulWeatherWidget::class.java)
        if (ids.isEmpty()) return@withContext Result.success()

        try {
            val snapshot = WeatherRepository.fetch()
            ids.forEach { id ->
                updateAppWidgetState(applicationContext, id) { state ->
                    state[WidgetState.temperature] = snapshot.temperature
                    state[WidgetState.feelsLike] = snapshot.feelsLike
                    state[WidgetState.rain] = snapshot.rain
                    state[WidgetState.wind] = snapshot.wind
                    state[WidgetState.windDirection] = snapshot.windDirection
                    state[WidgetState.humidity] = snapshot.humidity
                    state[WidgetState.station] = snapshot.station
                    state[WidgetState.freshness] = snapshot.freshness
                    state[WidgetState.observedAt] = snapshot.observedAt
                    state[WidgetState.rainForecast] = snapshot.rainForecast
                    state[WidgetState.diagnostic] = ""
                    for (index in 0 until 5) {
                        val day = snapshot.daily.getOrNull(index)
                        state[WidgetState.day(index, "label")] = day?.day ?: "—"
                        state[WidgetState.day(index, "icon")] = day?.icon ?: "·"
                        state[WidgetState.day(index, "high")] = day?.high ?: "—°"
                        state[WidgetState.day(index, "low")] = day?.low ?: "—°"
                    }
                }
                IstanbulWeatherWidget().update(applicationContext, id)
            }
            android.util.Log.i(TAG, "Widget data updated successfully; widgets=" + ids.size)
            Result.success()
        } catch (error: Exception) {
            val detail = friendlyError(error)
            android.util.Log.e(TAG, "Background weather fetch failed: " + detail, error)
            ids.forEach { id ->
                runCatching {
                    updateAppWidgetState(applicationContext, id) { state ->
                        state[WidgetState.freshness] = "BAĞLANTI SORUNU"
                        state[WidgetState.diagnostic] = detail
                    }
                    IstanbulWeatherWidget().update(applicationContext, id)
                }.onFailure { updateError ->
                    android.util.Log.e(TAG, "Could not publish widget diagnostic", updateError)
                }
            }
            if (runAttemptCount < 5) Result.retry() else Result.failure()
        }
    }

    private fun friendlyError(error: Exception): String {
        val cause = generateSequence(error) { it.cause }.last()
        return when (cause) {
            is UnknownHostException -> "DNS: hava sunucusuna ulaşılamadı"
            is SocketTimeoutException -> "Bağlantı zaman aşımına uğradı"
            is SSLException -> "Güvenli sunucu bağlantısı kurulamadı"
            else -> (error.message ?: error.javaClass.simpleName).take(110)
        }
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
