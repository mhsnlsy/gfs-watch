package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class WeatherWidgetWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val manager = AppWidgetManager.getInstance(applicationContext)
        val ids = manager.getAppWidgetIds(
            ComponentName(applicationContext, IstanbulWeatherWidgetReceiver::class.java)
        )
        if (ids.isEmpty()) return@withContext Result.success()

        val stationKey = applicationContext
            .getSharedPreferences("istanbul_weather_widget", Context.MODE_PRIVATE)
            .getString("selected_station", "eyupsultan") ?: "eyupsultan"

        try {
            val snapshot = WeatherRepository.fetch(stationKey)
            WeatherWidgetViews.refresh(applicationContext, manager, ids, snapshot)
            android.util.Log.i(
                TAG,
                "Homepage-style dashboard refreshed; station=$stationKey; " +
                    "ageMinutes=${snapshot.ageMinutes}; history=${snapshot.historyCount}; " +
                    "rainHistory=${snapshot.rainHistoryCount}"
            )
            Result.success()
        } catch (error: Throwable) {
            android.util.Log.e(TAG, "Widget refresh failed", error)
            val message = error.message ?: error.javaClass.simpleName
            WeatherWidgetViews.showRefreshFailure(applicationContext, manager, ids, message.take(140))
            Result.failure()
        }
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
