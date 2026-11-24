package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent

class IstanbulWeatherWidgetReceiver : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        WeatherWidgetScheduler.cancelObsoleteSchedules(context)
        ids.forEach { id -> WeatherWidgetViews.showLoading(context, manager, id) }
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            WeatherWidgetScheduler.MANUAL_REFRESH_ACTION -> {
                val manager = AppWidgetManager.getInstance(context)
                val ids = manager.getAppWidgetIds(
                    android.content.ComponentName(context, IstanbulWeatherWidgetReceiver::class.java)
                )
                if (ids.isNotEmpty()) WeatherWidgetScheduler.refreshNow(context)
            }
            WeatherWidgetScheduler.SELECT_STATION_ACTION -> {
                val key = intent.getStringExtra(WeatherWidgetScheduler.EXTRA_STATION_KEY)
                    ?.takeIf { it in setOf("enka", "eyupsultan", "sisli") } ?: "eyupsultan"
                context.getSharedPreferences("istanbul_weather_widget", Context.MODE_PRIVATE)
                    .edit().putString("selected_station", key).apply()
                WeatherWidgetScheduler.refreshNow(context)
            }
        }
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.cancelObsoleteSchedules(context)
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
        WeatherWidgetScheduler.cancelAll(context)
        super.onDisabled(context)
    }
}
