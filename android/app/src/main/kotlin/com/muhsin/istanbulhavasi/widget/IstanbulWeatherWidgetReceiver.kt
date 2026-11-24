package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class IstanbulWeatherWidgetReceiver : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        // Put a visible loading state immediately; do not leave Android's
        // initialLayout looking like a dead widget.
        appWidgetIds.forEach { id ->
            WeatherWidgetViews.showLoading(context, appWidgetManager, id)
        }

        // Fetch the live station directly from the provider lifecycle event.
        // This is the critical path for first installation: it does not depend
        // on a separate Glance state update reaching the launcher.
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                WeatherWidgetViews.refresh(context, appWidgetManager, appWidgetIds)
            } finally {
                pending.finish()
            }
        }

        WeatherWidgetScheduler.schedule(context)
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.schedule(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: android.os.Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        WeatherWidgetViews.showLoading(context, appWidgetManager, appWidgetId)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancel(context)
        super.onDisabled(context)
    }
}
