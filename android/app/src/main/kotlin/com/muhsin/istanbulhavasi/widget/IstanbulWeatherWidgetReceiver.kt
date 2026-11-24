package com.muhsin.istanbulhavasi.widget

import android.content.Context
import androidx.glance.appwidget.GlanceAppWidgetReceiver

class IstanbulWeatherWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget = IstanbulWeatherWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WeatherWidgetScheduler.schedule(context)
        WeatherWidgetScheduler.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        WeatherWidgetScheduler.cancel(context)
        super.onDisabled(context)
    }
}
