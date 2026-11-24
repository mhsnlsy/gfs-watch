package com.muhsin.istanbulhavasi.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.muhsin.istanbulhavasi.MainActivity
import com.muhsin.istanbulhavasi.R
import java.util.Locale

object WeatherWidgetViews {

    fun showLoading(context: Context, manager: AppWidgetManager, id: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
        views.setTextViewText(R.id.widget_status, "CANLI VERİ ALINIYOR")
        views.setTextViewText(R.id.widget_station, "MGM Eyüpsultan · İstanbul")
        views.setTextViewText(R.id.widget_temperature, "—°")
        views.setTextViewText(R.id.widget_feels, "Hissedilen —°")
        views.setTextViewText(R.id.widget_rain, "— mm")
        views.setTextViewText(R.id.widget_wind, "— km/sa")
        views.setTextViewText(R.id.widget_humidity, "—%")
        views.setTextViewText(R.id.widget_dew, "—°")
        views.setTextViewText(R.id.widget_pressure, "— hPa")
        views.setTextViewText(R.id.widget_observed, "MGM 18101 bağlantısı kuruluyor…")
        views.setTextViewText(R.id.widget_rain_brief, "Yağış saatleri yükleniyor…")
        views.setTextViewText(R.id.widget_temperature_brief, "Beş günlük sıcaklık eğilimi yükleniyor…")
        manager.updateAppWidget(id, views)
        attachActions(context, views, id)
        manager.updateAppWidget(id, views)
    }

    fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray, snapshot: WeatherSnapshot) {
        val tempChart = WeatherWidgetCharts.temperatureHistory(context, snapshot.history)
        val rainChart = WeatherWidgetCharts.rainHistory(context, snapshot.history)

        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
            val options = manager.getAppWidgetOptions(id)
            val heightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 280)
            val showHistory = heightDp >= 420
            views.setViewVisibility(R.id.widget_history_panel, if (showHistory) android.view.View.VISIBLE else android.view.View.GONE)
            views.setViewVisibility(R.id.widget_temperature_brief, if (heightDp >= 320) android.view.View.VISIBLE else android.view.View.GONE)
            views.setTextViewText(R.id.widget_status, snapshot.freshness)
            views.setTextViewText(R.id.widget_station, snapshot.stationName + " · İstanbul")
            views.setTextViewText(R.id.widget_temperature, snapshot.temperature)
            views.setTextViewText(R.id.widget_feels, "Hissedilen " + snapshot.feelsLike)
            views.setTextViewText(R.id.widget_feels_grid, snapshot.feelsLike)
            views.setTextViewText(R.id.widget_rain, snapshot.rain)
            views.setTextViewText(R.id.widget_wind, snapshot.wind)
            views.setTextViewText(R.id.widget_wind_direction, snapshot.windDirection)
            views.setTextViewText(R.id.widget_humidity, snapshot.humidity)
            views.setTextViewText(R.id.widget_dew, snapshot.dewPoint)
            views.setTextViewText(R.id.widget_pressure, snapshot.pressure)
            views.setTextViewText(R.id.widget_observed, snapshot.observedAt)
            val recentTemperatures = snapshot.history.mapNotNull { it.temperatureC }
            val recentRain = snapshot.history.mapNotNull { it.rain1hMm }
            views.setTextViewText(R.id.widget_temp_history_meta, if (recentTemperatures.isEmpty()) "Sıcaklık kaydı bekleniyor" else "${recentTemperatures.size} kayıt · 30 dk ortalama")
            views.setTextViewText(R.id.widget_rain_history_meta, if (recentRain.isEmpty()) "MGM · arşiv bekleniyor" else "${recentRain.size} kayıt · saatlik kayan toplam")

            val rainBadge = if ((snapshot.rain.removeSuffix(" mm").replace(',', '.').toDoubleOrNull() ?: 0.0) >= 0.1) {
                "Yağış var · son 1 saatte " + snapshot.rain
            } else {
                "Yağış yok"
            }
            val windBadge = windBadge(snapshot.windDirection, snapshot.wind)
            views.setTextViewText(
                R.id.widget_current_brief,
                if (windBadge.isBlank()) rainBadge else "$rainBadge · $windBadge"
            )

            val deltaText = snapshot.temperature24hDelta?.let { delta ->
                when {
                    kotlin.math.abs(delta) < 0.05 -> "Son 24 saatle aynı sıcaklık"
                    delta > 0 -> "Son 24 saatten ${format(delta)}° daha sıcak"
                    else -> "Son 24 saatten ${format(kotlin.math.abs(delta))}° daha soğuk"
                }
            }.orEmpty()
            views.setTextViewText(R.id.widget_24h_delta, deltaText)
            views.setTextViewText(R.id.widget_station_compare, snapshot.temperatureCompare)

            views.setTextViewText(
                R.id.widget_rain_brief,
                snapshot.rainForecastLines.joinToString("\n").ifBlank { "Önümüzdeki beş gün için yağış tahmini bekleniyor." }
            )
            views.setTextViewText(R.id.widget_temperature_brief, snapshot.temperatureNarrative)

            for (index in 0 until 5) {
                val day = snapshot.daily.getOrNull(index)
                views.setTextViewText(dayLabelId(index), day?.label ?: "—")
                views.setTextViewText(dayIconId(index), day?.icon ?: "·")
                views.setTextViewText(dayHighId(index), day?.high ?: "—°")
                views.setTextViewText(dayLowId(index), day?.low ?: "—°")
            }

            views.setImageViewBitmap(R.id.widget_temp_history_chart, tempChart)
            views.setImageViewBitmap(R.id.widget_rain_history_chart, rainChart)

            attachActions(context, views, id)
            manager.updateAppWidget(id, views)
        }
    }

    fun showRefreshFailure(context: Context, manager: AppWidgetManager, ids: IntArray, message: String) {
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
            views.setTextViewText(R.id.widget_status, "SON VERİ KORUNUYOR")
            views.setTextViewText(R.id.widget_refresh_note, "Yenileme başarısız: $message")
            attachActions(context, views, id)
            manager.partiallyUpdateAppWidget(id, views)
        }
    }

    private fun attachActions(context: Context, views: RemoteViews, id: Int) {
        val refreshIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = WeatherWidgetScheduler.MANUAL_REFRESH_ACTION
        }
        val refreshPending = PendingIntent.getBroadcast(
            context,
            51_000 + id,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_refresh, refreshPending)

        val openIntent = Intent(context, MainActivity::class.java)
        val openPending = PendingIntent.getActivity(
            context,
            52_000 + id,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_open_app, openPending)
        views.setOnClickPendingIntent(R.id.widget_temperature, openPending)
    }

    private fun windBadge(direction: String, wind: String): String {
        val speed = wind.substringBefore(" ").replace(',', '.').toDoubleOrNull() ?: 0.0
        if (speed < 10.5) return ""
        return when {
            direction.contains("Kuzeybatı", true) || direction.contains("Kuzey-kuzeybatı", true) ||
                direction.contains("Batı-kuzeybatı", true) -> "Karayel hâkim"
            direction.contains("Kuzeydoğu", true) || direction.contains("Kuzey-kuzeydoğu", true) ||
                direction.contains("Doğu-kuzeydoğu", true) -> "Poyraz hâkim"
            direction.contains("Güney", true) || direction.contains("Batı-güneybatı", true) ||
                direction.contains("Batı", true) -> "Lodos hâkim"
            else -> ""
        }
    }

    private fun format(value: Double): String =
        String.format(Locale("tr", "TR"), "%.1f", value).replace('.', ',')

    private fun dayLabelId(i: Int) = when (i) {
        0 -> R.id.day0_label; 1 -> R.id.day1_label; 2 -> R.id.day2_label; 3 -> R.id.day3_label; else -> R.id.day4_label
    }
    private fun dayIconId(i: Int) = when (i) {
        0 -> R.id.day0_icon; 1 -> R.id.day1_icon; 2 -> R.id.day2_icon; 3 -> R.id.day3_icon; else -> R.id.day4_icon
    }
    private fun dayHighId(i: Int) = when (i) {
        0 -> R.id.day0_high; 1 -> R.id.day1_high; 2 -> R.id.day2_high; 3 -> R.id.day3_high; else -> R.id.day4_high
    }
    private fun dayLowId(i: Int) = when (i) {
        0 -> R.id.day0_low; 1 -> R.id.day1_low; 2 -> R.id.day2_low; 3 -> R.id.day3_low; else -> R.id.day4_low
    }
}
