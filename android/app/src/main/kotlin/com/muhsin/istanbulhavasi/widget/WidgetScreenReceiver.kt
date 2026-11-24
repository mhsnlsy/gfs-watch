package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent

/**
 * Refreshes once after Android reports that the user is present again
 * following wake-up / keyguard dismissal. The fetch itself runs in WorkManager,
 * so this short broadcast callback never performs network I/O.
 */
class WidgetScreenReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_USER_PRESENT) return

        WeatherWidgetScheduler.cancelObsoleteSchedules(context)

        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(
            ComponentName(context, IstanbulWeatherWidgetReceiver::class.java)
        )
        if (ids.isNotEmpty()) {
            WeatherWidgetScheduler.refreshNow(context)
        }
    }
}
