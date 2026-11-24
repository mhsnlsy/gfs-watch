package com.muhsin.istanbulhavasi.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.work.*
import java.util.concurrent.TimeUnit

object WeatherWidgetScheduler {
    private const val PERIODIC_WORK = "istanbul-havasi-widget-refresh"
    private const val IMMEDIATE_WORK = "istanbul-havasi-widget-refresh-now"
    const val ALARM_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH"

    private fun networkConstraints() = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    fun schedule(context: Context) {
        // AlarmManager is used for the widget heartbeat because WorkManager's
        // periodic minimum is 15 minutes. The station itself is refreshed
        // every ~5 minutes, so the widget should follow that cadence.
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = ALARM_ACTION
        }
        val pending = PendingIntent.getBroadcast(
            context, 4701, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val first = System.currentTimeMillis() + 5 * 60_000L
        alarm.setInexactRepeating(
            AlarmManager.RTC_WAKEUP,
            first,
            5 * 60_000L,
            pending
        )

        // Keep WorkManager as a resilient fallback for devices that defer alarms.
        val request = PeriodicWorkRequestBuilder<WeatherWidgetWorker>(15, TimeUnit.MINUTES)
            .setConstraints(networkConstraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(PERIODIC_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK, ExistingPeriodicWorkPolicy.UPDATE, request
        )
    }

    fun refreshNow(context: Context) {
        val request = OneTimeWorkRequestBuilder<WeatherWidgetWorker>()
            .setConstraints(networkConstraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 20, TimeUnit.SECONDS)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .addTag(IMMEDIATE_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            IMMEDIATE_WORK, ExistingWorkPolicy.REPLACE, request
        )
    }

    fun cancel(context: Context) {
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = ALARM_ACTION
        }
        val pending = PendingIntent.getBroadcast(
            context, 4701, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        alarm.cancel(pending)
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC_WORK)
        WorkManager.getInstance(context).cancelUniqueWork(IMMEDIATE_WORK)
    }
}
