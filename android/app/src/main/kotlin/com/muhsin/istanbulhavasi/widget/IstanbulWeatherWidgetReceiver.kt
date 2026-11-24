package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent

class IstanbulWeatherWidgetReceiver : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        WeatherWidgetScheduler.cancelObsoleteSchedules(context)
        ids.forEach { id -> WeatherWidgetViews.showLoading(context, manager, id) }
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        // Process custom refresh taps before AppWidgetProvider standard actions.
        if (intent.action == WeatherWidgetScheduler.MANUAL_REFRESH_ACTION) {
            refreshIfPresent(context)
            return
        }
        super.onReceive(context, intent)
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.cancelObsoleteSchedules(context)
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancelAll(context)
        super.onDisabled(context)
    }

    private fun refreshIfPresent(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(
            ComponentName(context, IstanbulWeatherWidgetReceiver::class.java)
        )
        if (ids.isEmpty()) return
        WeatherWidgetViews.showRefreshing(context, manager, ids)
        WeatherWidgetScheduler.refreshNow(context)
    }
}
