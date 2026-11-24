package com.muhsin.istanbulhavasi.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import com.muhsin.istanbulhavasi.MainActivity
import com.muhsin.istanbulhavasi.R
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max

object WeatherWidgetViews {

    fun showLoading(context: Context, manager: AppWidgetManager, id: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
        views.setTextViewText(R.id.widget_status, "CANLI VERİ ALINIYOR")
        views.setTextViewText(R.id.widget_station, "MGM Eyüpsultan · İstanbul")
        views.setTextViewText(R.id.widget_temperature, "—°")
        views.setTextViewText(R.id.widget_weather_icon, "🌤")
        views.setTextViewText(R.id.widget_feels, "—°")
        views.setTextViewText(R.id.widget_rain, "— mm")
        views.setTextViewText(R.id.widget_wind, "— km/sa")
        views.setTextViewText(R.id.widget_wind_direction, "—")
        views.setTextViewText(R.id.widget_humidity, "—%")
        views.setTextViewText(R.id.widget_dew, "—°")
        views.setTextViewText(R.id.widget_pressure, "— hPa")
        views.setTextViewText(R.id.widget_observed, "MGM 18101 bağlantısı kuruluyor…")
        views.setTextViewText(R.id.widget_sun_times, "Gün doğumu — · Gün batımı —")
        views.setTextViewText(R.id.widget_current_brief, "Canlı gözlem yükleniyor…")
        views.setTextViewText(R.id.widget_forecast_rain_brief, "MeteoPT GFS yağış tahmini bekleniyor…")
        views.setTextViewText(R.id.widget_rain_lines, "Yağış saatleri yükleniyor…")
        views.setTextViewText(R.id.widget_temperature_brief, "Beş günlük sıcaklık eğilimi yükleniyor…")
        attachActions(context, views, id, "eyupsultan")
        manager.updateAppWidget(id, views)
    }

    fun refresh(
        context: Context,
        manager: AppWidgetManager,
        ids: IntArray,
        snapshot: WeatherSnapshot
    ) {
        val temperatureChart = WeatherWidgetCharts.temperatureHistory(context, snapshot.history)
        val rainChart = WeatherWidgetCharts.rainHistory(context, snapshot.rainHistory)
        val now = System.currentTimeMillis()
        val since = now - 24 * 60 * 60_000L
        val tempSamples = snapshot.history.filter {
            it.timeMillis in since..now && it.temperatureC != null
        }
        val rainSamples = snapshot.rainHistory.filter {
            it.timeMillis in since..now && it.rain1hMm != null
        }
        val tempValues = tempSamples.mapNotNull { it.temperatureC }
        val rainValues = rainSamples.mapNotNull { it.rain1hMm }
        val minTemp = tempValues.minOrNull()
        val maxTemp = tempValues.maxOrNull()
        val minRain = rainValues.minOrNull()
        val maxRain = rainValues.maxOrNull()
        val stationLabel = when (snapshot.stationKey) {
            "enka" -> "ENKA BALMUMCU"
            "sisli" -> "ŞİŞLİ"
            else -> "EYÜPSULTAN"
        }

        ids.forEach { id ->
            val options = manager.getAppWidgetOptions(id)
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)

            views.setTextViewText(R.id.widget_station, snapshot.stationName + " · İstanbul")
            views.setTextViewText(R.id.widget_status, snapshot.freshness)
            views.setTextViewText(R.id.widget_temperature, snapshot.temperature)
            views.setTextViewText(R.id.widget_weather_icon, snapshot.weatherIcon)
            views.setTextViewText(R.id.widget_feels, snapshot.feelsLike)
            views.setTextViewText(R.id.widget_feels_range, snapshot.feelsLikeRange)
            views.setTextViewText(R.id.widget_wind, snapshot.wind)
            views.setTextViewText(R.id.widget_wind_direction, snapshot.windDirection)
            views.setTextViewText(R.id.widget_humidity, snapshot.humidity)
            views.setTextViewText(R.id.widget_dew, snapshot.dewPoint)
            views.setTextViewText(R.id.widget_rain, snapshot.rain)
            views.setTextViewText(R.id.widget_pressure, snapshot.pressure)
            views.setTextViewText(R.id.widget_observed, snapshot.observedAt)
            views.setTextViewText(R.id.widget_sun_times, snapshot.sunTimes)
            views.setTextViewText(R.id.widget_current_brief, snapshot.currentBrief)
            views.setTextViewText(R.id.widget_forecast_rain_brief, snapshot.forecastRainBrief)
            views.setTextViewText(
                R.id.widget_station_compare,
                snapshot.temperatureCompare
            )

            val deltaText = snapshot.temperature24hDelta?.let { delta ->
                when {
                    kotlin.math.abs(delta) < 0.05 -> "Son 24 saatle aynı sıcaklık"
                    delta > 0 -> "Son 24 saatten ${format(delta)}° daha sıcak"
                    else -> "Son 24 saatten ${format(kotlin.math.abs(delta))}° daha soğuk"
                }
            }.orEmpty()
            views.setTextViewText(R.id.widget_24h_delta, deltaText)

            views.setTextViewText(
                R.id.widget_rain_lines,
                snapshot.rainForecastLines.joinToString("\n")
                    .ifBlank { "Önümüzdeki beş gün için yağış tahmini bekleniyor." }
            )
            views.setTextViewText(R.id.widget_temperature_brief, snapshot.temperatureNarrative)

            views.setTextViewText(R.id.widget_history_station_source, "$stationLabel · GERÇEK ÖLÇÜMLER")
            views.setImageViewBitmap(R.id.widget_temp_history_chart, temperatureChart)
            views.setImageViewBitmap(R.id.widget_rain_history_chart, rainChart)
            views.setTextViewText(
                R.id.widget_temp_range_badge,
                if (minTemp != null && maxTemp != null) {
                    "24 saatte min ${format(minTemp)} °C · max ${format(maxTemp)} °C"
                } else "Sıcaklık arşivi birikiyor"
            )
            views.setTextViewText(
                R.id.widget_rain_range_badge,
                if (minRain != null && maxRain != null) {
                    "24 saatte min ${format(minRain)} mm · max ${format(maxRain)} mm / 1 sa"
                } else "Yağış arşivi birikiyor"
            )
            views.setTextViewText(
                R.id.widget_temp_history_meta,
                "$stationLabel · ${tempSamples.size} kayıt · son ölçüm ${snapshot.temperature} · 30 dk ortalama / min–maks"
            )
            views.setTextViewText(
                R.id.widget_rain_history_meta,
                "MGM · ${rainSamples.size} kayıt · kayan 1 saatlik toplam · saatlik adım"
            )
            views.setTextViewText(
                R.id.widget_history_source_note,
                when (snapshot.stationKey) {
                    "enka" -> "Sıcaklık, nem, basınç ve rüzgâr: ENKA. Yağış: MGM Şişli ölçümleri."
                    "sisli" -> "Sıcaklık ve yağış: MGM Şişli ölçümleri."
                    else -> "Sıcaklık ve yağış: MGM Eyüpsultan ölçümleri."
                }
            )

            setStationSelector(views, snapshot.stationKey)
            attachActions(context, views, id, snapshot.stationKey)
            manager.updateAppWidget(id, views)
        }
    }

    fun showRefreshFailure(
        context: Context,
        manager: AppWidgetManager,
        ids: IntArray,
        message: String
    ) {
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
            views.setTextViewText(R.id.widget_status, "SON VERİ KORUNUYOR")
            views.setTextViewText(R.id.widget_refresh_note, "Yenileme başarısız: $message")
            manager.partiallyUpdateAppWidget(id, views)
        }
    }

    private fun setStationSelector(views: RemoteViews, selected: String) {
        val buttons = listOf(
            Triple("enka", R.id.widget_station_enka, "ENKA Balmumcu"),
            Triple("eyupsultan", R.id.widget_station_eyupsultan, "Eyüpsultan"),
            Triple("sisli", R.id.widget_station_sisli, "Şişli")
        )
        buttons.forEach { (key, id, _) ->
            val active = key == selected
            views.setTextColor(id, if (active) Color.rgb(224, 246, 246) else Color.rgb(150, 178, 190))
            views.setInt(
                id,
                "setBackgroundResource",
                if (active) R.drawable.widget_station_selected_bg else R.drawable.widget_station_bg
            )
        }
    }

    private fun attachActions(context: Context, views: RemoteViews, id: Int, selected: String) {
        val refreshIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = WeatherWidgetScheduler.MANUAL_REFRESH_ACTION
        }
        val refreshPending = PendingIntent.getBroadcast(
            context, 51_000 + id, refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_refresh, refreshPending)

        stationPending(context, views, id, "enka", R.id.widget_station_enka)
        stationPending(context, views, id, "eyupsultan", R.id.widget_station_eyupsultan)
        stationPending(context, views, id, "sisli", R.id.widget_station_sisli)

        val openPending = PendingIntent.getActivity(
            context, 52_000 + id, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_open_app, openPending)
        views.setOnClickPendingIntent(R.id.widget_temperature, openPending)
    }

    private fun stationPending(context: Context, views: RemoteViews, widgetId: Int, key: String, viewId: Int) {
        val intent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = WeatherWidgetScheduler.SELECT_STATION_ACTION
            putExtra(WeatherWidgetScheduler.EXTRA_STATION_KEY, key)
        }
        val pending = PendingIntent.getBroadcast(
            context, 53_000 + widgetId * 10 + key.hashCode().and(0x7ff), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(viewId, pending)
    }

    private fun format(value: Double): String =
        String.format(Locale("tr", "TR"), "%.1f", value).replace('.', ',')
}
