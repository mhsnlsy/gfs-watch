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

/**
 * The widget is deliberately event-driven:
 * - one refresh when first placed on the launcher,
 * - one refresh after the user unlocks/wakes the phone,
 * - one refresh when the user taps the widget refresh control.
 *
 * No repeating AlarmManager or PeriodicWorkManager request is scheduled.
 */
object WeatherWidgetScheduler {
    private const val PERIODIC_WORK = "istanbul-havasi-full-dashboard-refresh"
    private const val IMMEDIATE_WORK = "istanbul-havasi-full-dashboard-refresh-now"
    private const val LEGACY_ALARM_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_ALARM"
    private const val LEGACY_ALARM_REQUEST_CODE = 4701

    const val MANUAL_REFRESH_ACTION = "com.muhsin.istanbulhavasi.widget.REFRESH_MANUAL"
    const val SELECT_STATION_ACTION = "com.muhsin.istanbulhavasi.widget.SELECT_STATION"
    const val EXTRA_STATION_KEY = "station_key"

    private fun networkConstraints() = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    /**
     * Remove repeating work created by earlier APK versions.
     * Called on package replacement, widget creation and screen unlock.
     */
    fun cancelObsoleteSchedules(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val legacyIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = LEGACY_ALARM_ACTION
        }
        val legacyPendingIntent = PendingIntent.getBroadcast(
            context,
            LEGACY_ALARM_REQUEST_CODE,
            legacyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        alarmManager.cancel(legacyPendingIntent)
        legacyPendingIntent.cancel()

        val workManager = WorkManager.getInstance(context)
        // The previous release also cancelled this name through cancelUniqueWork.
        workManager.cancelUniqueWork(PERIODIC_WORK)
    }

    /**
     * Enqueue one network refresh. KEEP prevents repeated screen/unlock taps
     * from restarting a refresh that is already running or queued.
     */
    fun refreshNow(context: Context) {
        val request = OneTimeWorkRequestBuilder<WeatherWidgetWorker>()
            .setConstraints(networkConstraints())
            .addTag(IMMEDIATE_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            IMMEDIATE_WORK,
            ExistingWorkPolicy.KEEP,
            request
        )
    }

    fun cancelAll(context: Context) {
        cancelObsoleteSchedules(context)
        WorkManager.getInstance(context).cancelUniqueWork(IMMEDIATE_WORK)
    }
}
