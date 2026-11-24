package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Bundle
import androidx.glance.appwidget.GlanceAppWidgetReceiver

class IstanbulWeatherWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget = IstanbulWeatherWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.schedule(context)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        // Do not rely on the launcher to perform the first network update.
        // The provider update event is the most reliable moment to start it.
        WeatherWidgetScheduler.schedule(context)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancel(context)
        super.onDisabled(context)
    }
}
