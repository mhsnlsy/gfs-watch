package com.muhsin.istanbulhavasi.widget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Cleans up recurring alarms/work left behind by earlier APK versions.
 * It intentionally does not refresh on boot or package replacement.
 */
class WidgetBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            WeatherWidgetScheduler.cancelObsoleteSchedules(context)
        }
    }
}
