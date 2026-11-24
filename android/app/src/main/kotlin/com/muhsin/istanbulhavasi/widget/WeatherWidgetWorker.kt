package com.muhsin.istanbulhavasi.widget

import android.content.Context
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

class WeatherWidgetWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        return try {
            val snapshot = WeatherRepository.fetch()
            val manager = GlanceAppWidgetManager(applicationContext)
            val ids = manager.getGlanceIds(IstanbulWeatherWidget::class.java)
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
            Result.success()
        } catch (error: Exception) {
            android.util.Log.w("IstanbulWeatherWidget", "Widget update failed", error)
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }
}
