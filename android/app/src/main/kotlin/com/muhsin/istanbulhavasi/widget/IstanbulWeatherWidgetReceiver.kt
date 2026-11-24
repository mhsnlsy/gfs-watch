package com.muhsin.istanbulhavasi.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class IstanbulWeatherWidgetReceiver : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { id -> WeatherWidgetViews.showLoading(context, manager, id) }
        refreshAsync(context, manager, ids)
        WeatherWidgetScheduler.schedule(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == WeatherWidgetScheduler.ALARM_ACTION) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                android.content.ComponentName(context, IstanbulWeatherWidgetReceiver::class.java)
            )
            if (ids.isNotEmpty()) refreshAsync(context, manager, ids)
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
        refreshAsync(context, manager, intArrayOf(appWidgetId))
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancel(context)
        super.onDisabled(context)
    }

    private fun refreshAsync(
        context: Context,
        manager: AppWidgetManager,
        ids: IntArray
    ) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                WeatherWidgetViews.refresh(context, manager, ids)
            } finally {
                pending.finish()
            }
        }
    }
}
