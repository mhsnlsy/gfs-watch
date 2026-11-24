package com.muhsin.istanbulhavasi.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager

/** Event-driven refresh only: add widget, unlock screen, station choice, or manual tap. */
object WeatherWidgetScheduler {
    private const val OLD_PERIODIC_WORK = "istanbul-havasi-full-dashboard-refresh"
    private const val IMMEDIATE_WORK = "istanbul-havasi-homepage-widget-refresh"
    private const val LEGACY_ALARM_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_ALARM"
    private const val LEGACY_ALARM_REQUEST_CODE = 4701

    const val MANUAL_REFRESH_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_MANUAL"
    const val SELECT_STATION_ACTION = "com.muhsin.istanbulhavasi.widget.SELECT_STATION"
    const val EXTRA_STATION_KEY = "station_key"

    private fun networkConstraints() = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    fun cancelObsoleteSchedules(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val oldIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = LEGACY_ALARM_ACTION
        }
        val oldPendingIntent = PendingIntent.getBroadcast(
            context, LEGACY_ALARM_REQUEST_CODE, oldIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        alarmManager.cancel(oldPendingIntent)
        oldPendingIntent.cancel()
        WorkManager.getInstance(context).cancelUniqueWork(OLD_PERIODIC_WORK)
        WorkManager.getInstance(context).cancelUniqueWork("istanbul-havasi-widget-refresh")
    }

    fun refreshNow(context: Context) {
        val request = OneTimeWorkRequestBuilder<WeatherWidgetWorker>()
            .setConstraints(networkConstraints())
            .addTag(IMMEDIATE_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            IMMEDIATE_WORK, ExistingWorkPolicy.KEEP, request
        )
    }

    fun cancelAll(context: Context) {
        cancelObsoleteSchedules(context)
        WorkManager.getInstance(context).cancelUniqueWork(IMMEDIATE_WORK)
    }
}
