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
            val snapshot = WeatherRepository.fetch()
            WeatherWidgetViews.refresh(applicationContext, manager, ids, snapshot)
            android.util.Log.i(
                TAG,
                "Event-driven widget refresh complete; ageMinutes=${snapshot.ageMinutes}; " +
                    "history=${snapshot.history.size}; runs=${snapshot.forecastRuns.size}"
            )
            Result.success()
        } catch (error: Throwable) {
            android.util.Log.e(TAG, "Event-driven widget refresh failed", error)
            val message = when (error) {
                is java.net.UnknownHostException -> "DNS"
                is java.net.SocketTimeoutException -> "zaman aşımı"
                is javax.net.ssl.SSLException -> "SSL"
                else -> (error.message ?: error.javaClass.simpleName).take(90)
            }
            WeatherWidgetViews.showRefreshFailure(applicationContext, manager, ids, message)

            // No automatic retry loop: the next attempt happens only on the
            // next screen unlock or explicit tap on the widget.
            Result.failure()
        }
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
