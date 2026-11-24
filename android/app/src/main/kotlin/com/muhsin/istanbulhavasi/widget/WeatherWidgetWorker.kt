package com.muhsin.istanbulhavasi.widget

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import android.appwidget.AppWidgetManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class WeatherWidgetWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val manager = AppWidgetManager.getInstance(applicationContext)
        val ids = manager.getAppWidgetIds(
            android.content.ComponentName(applicationContext, IstanbulWeatherWidgetReceiver::class.java)
        )
        if (ids.isEmpty()) return@withContext Result.success()

        return@withContext try {
            WeatherWidgetViews.refresh(applicationContext, manager, ids)
            Result.success()
        } catch (error: Throwable) {
            android.util.Log.e(TAG, "Widget background refresh failed", error)
            if (runAttemptCount < 5) Result.retry() else Result.failure()
        }
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
