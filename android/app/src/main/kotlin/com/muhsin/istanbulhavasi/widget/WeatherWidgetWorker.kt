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

        try {
            val snapshot = WeatherRepository.fetch(applicationContext)
            WeatherWidgetViews.refresh(applicationContext, manager, ids, snapshot)
            android.util.Log.i(
                TAG,
                "Homepage-style widget refreshed; station=${snapshot.stationKey}; " +
                    "ageMinutes=${snapshot.ageMinutes}; history=${snapshot.history.size}; " +
                    "rainHistory=${snapshot.rainHistory.size}"
            )
            Result.success()
        } catch (error: Throwable) {
            android.util.Log.e(TAG, "Widget refresh failed", error)
            val message = when (error) {
                is java.net.UnknownHostException -> error.message ?: "DNS çözümlenemedi"
                is java.net.SocketTimeoutException -> "Sunucu zaman aşımı"
                is javax.net.ssl.SSLException -> "Güvenli bağlantı hatası"
                else -> (error.message ?: error.javaClass.simpleName).take(110)
            }
            WeatherWidgetViews.showRefreshFailure(applicationContext, manager, ids, message)
            // The next refresh is only on screen unlock or explicit tap.
            Result.failure()
        }
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
