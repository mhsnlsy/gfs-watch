package com.muhsin.istanbulhavasi.widget

import com.muhsin.istanbulhavasi.R

import android.appwidget.AppWidgetManager
import android.content.Context
import android.widget.RemoteViews
import java.util.Locale

object WeatherWidgetViews {

    fun showLoading(context: Context, manager: AppWidgetManager, id: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_weather)
        views.setTextViewText(R.id.widget_status, "VERİ ALINIYOR")
        views.setTextViewText(R.id.widget_station, "Eyüpsultan · İstanbul")
        views.setTextViewText(R.id.widget_temperature, "—°")
        views.setTextViewText(R.id.widget_feels, "Hissedilen —°")
        views.setTextViewText(R.id.widget_rain, "— mm")
        views.setTextViewText(R.id.widget_wind, "— km/sa")
        views.setTextViewText(R.id.widget_direction, "Yön —")
        views.setTextViewText(R.id.widget_humidity, "—%")
        views.setTextViewText(R.id.widget_forecast, "Canlı gözlem yükleniyor…")
        views.setTextViewText(R.id.widget_observed, "Bağlantı kuruluyor…")
        manager.updateAppWidget(id, views)
    }

    suspend fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray) {
        try {
            val snapshot = WeatherRepository.fetch()
            ids.forEach { id ->
                val views = RemoteViews(context.packageName, R.layout.widget_weather)
                views.setTextViewText(R.id.widget_status, snapshot.freshness)
                views.setTextViewText(R.id.widget_station, snapshot.station + " · İstanbul")
                views.setTextViewText(R.id.widget_temperature, snapshot.temperature)
                views.setTextViewText(R.id.widget_feels, "Hissedilen " + snapshot.feelsLike)
                views.setTextViewText(R.id.widget_rain, snapshot.rain)
                views.setTextViewText(R.id.widget_wind, snapshot.wind)
                views.setTextViewText(R.id.widget_direction, snapshot.windDirection)
                views.setTextViewText(R.id.widget_humidity, snapshot.humidity)
                views.setTextViewText(R.id.widget_forecast, snapshot.rainForecast)
                views.setTextViewText(R.id.widget_observed, snapshot.observedAt)
                for (index in 0 until 5) {
                    val day = snapshot.daily.getOrNull(index)
                    views.setTextViewText(dayId(index, "label"), day?.day ?: "—")
                    views.setTextViewText(dayId(index, "icon"), day?.icon ?: "·")
                    views.setTextViewText(dayId(index, "high"), day?.high ?: "—°")
                    views.setTextViewText(dayId(index, "low"), day?.low ?: "—°")
                }
                manager.updateAppWidget(id, views)
            }
        } catch (error: Throwable) {
            val message = when (error) {
                is java.net.UnknownHostException -> "DNS bağlantısı kurulamadı"
                is java.net.SocketTimeoutException -> "Sunucu zaman aşımına uğradı"
                is javax.net.ssl.SSLException -> "Güvenli bağlantı kurulamadı"
                else -> (error.message ?: error.javaClass.simpleName).take(100)
            }
            ids.forEach { id ->
                val views = RemoteViews(context.packageName, R.layout.widget_weather)
                views.setTextViewText(R.id.widget_status, "BAĞLANTI SORUNU")
                views.setTextViewText(R.id.widget_station, "Eyüpsultan · İstanbul")
                views.setTextViewText(R.id.widget_temperature, "—°")
                views.setTextViewText(R.id.widget_forecast, message)
                views.setTextViewText(R.id.widget_observed, "Yenilemek için uygulamayı aç")
                manager.updateAppWidget(id, views)
            }
            throw error
        }
    }

    private fun dayId(index: Int, part: String): Int {
        return when ("$index:$part") {
            "0:label" -> R.id.day0_label; "0:icon" -> R.id.day0_icon; "0:high" -> R.id.day0_high; "0:low" -> R.id.day0_low
            "1:label" -> R.id.day1_label; "1:icon" -> R.id.day1_icon; "1:high" -> R.id.day1_high; "1:low" -> R.id.day1_low
            "2:label" -> R.id.day2_label; "2:icon" -> R.id.day2_icon; "2:high" -> R.id.day2_high; "2:low" -> R.id.day2_low
            "3:label" -> R.id.day3_label; "3:icon" -> R.id.day3_icon; "3:high" -> R.id.day3_high; "3:low" -> R.id.day3_low
            else -> when (part) {
                "label" -> R.id.day4_label; "icon" -> R.id.day4_icon; "high" -> R.id.day4_high; else -> R.id.day4_low
            }
        }
    }
}
