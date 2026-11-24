package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent

class IstanbulWeatherWidgetReceiver : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { id -> WeatherWidgetViews.showLoading(context, manager, id) }
        WeatherWidgetScheduler.schedule(context)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            WeatherWidgetScheduler.ALARM_ACTION,
            WeatherWidgetScheduler.MANUAL_REFRESH_ACTION -> {
                val manager = AppWidgetManager.getInstance(context)
                val ids = manager.getAppWidgetIds(
                    android.content.ComponentName(context, IstanbulWeatherWidgetReceiver::class.java)
                )
                if (ids.isNotEmpty()) WeatherWidgetScheduler.refreshNow(context)
            }
        }
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.schedule(context)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: android.os.Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, manager, appWidgetId, newOptions)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancel(context)
        super.onDisabled(context)
    }
}
