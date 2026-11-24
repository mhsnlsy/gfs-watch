package com.muhsin.istanbulhavasi.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

object WeatherWidgetScheduler {
    private const val PERIODIC_WORK = "istanbul-havasi-full-dashboard-refresh"
    private const val IMMEDIATE_WORK = "istanbul-havasi-full-dashboard-refresh-now"
    const val ALARM_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_ALARM"
    const val MANUAL_REFRESH_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_MANUAL"

    private fun networkConstraints() = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    fun schedule(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val alarmIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = ALARM_ACTION
        }
        val alarmPending = PendingIntent.getBroadcast(
            context, 4701, alarmIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        alarmManager.setInexactRepeating(
            AlarmManager.RTC_WAKEUP,
            System.currentTimeMillis() + 2 * 60_000L,
            2 * 60_000L,
            alarmPending
        )

        // Resilient backup. WorkManager deliberately remains separate from the
        // 2-minute alarm because Android's minimum periodic interval is 15 min.
        val request = PeriodicWorkRequestBuilder<WeatherWidgetWorker>(15, TimeUnit.MINUTES)
            .setConstraints(networkConstraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(PERIODIC_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK, ExistingPeriodicWorkPolicy.UPDATE, request
        )
        android.util.Log.i(TAG, "Widget refresh scheduled: 2-minute inexact alarm + 15-minute WorkManager backup")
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
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val alarmIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = ALARM_ACTION
        }
        val alarmPending = PendingIntent.getBroadcast(
            context, 4701, alarmIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        alarmManager.cancel(alarmPending)
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC_WORK)
        WorkManager.getInstance(context).cancelUniqueWork(IMMEDIATE_WORK)
    }

    companion object { private const val TAG = "IstanbulWeatherWidget" }
}
