package com.muhsin.istanbulhavasi.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.muhsin.istanbulhavasi.MainActivity
import com.muhsin.istanbulhavasi.R
import java.util.Locale
import kotlin.math.abs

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
        views.setTextViewText(R.id.widget_humidity, "—%")
        views.setTextViewText(R.id.widget_dew, "—°")
        views.setTextViewText(R.id.widget_pressure, "— hPa")
        views.setTextViewText(R.id.widget_observed, "MGM istasyonuna bağlanılıyor…")
        views.setTextViewText(R.id.widget_sun_times, "Gün doğumu — · Gün batımı —")
        views.setTextViewText(R.id.widget_current_brief, "Canlı gözlem alınıyor…")
        views.setTextViewText(R.id.widget_forecast_headline, "MeteoPT GFS tahmini yükleniyor…")
        views.setTextViewText(R.id.widget_rain_brief, "Yağış saatleri yükleniyor…")
        views.setTextViewText(R.id.widget_temperature_brief, "Beş günlük sıcaklık özeti yükleniyor…")
        attachActions(context, views, id)
        manager.updateAppWidget(id, views)
    }

    fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray, snapshot: WeatherSnapshot) {
        val tempChart = WeatherWidgetCharts.temperatureHistory(context, snapshot.history)
        val rainChart = WeatherWidgetCharts.rainHistory(context, snapshot.rainHistory)

        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
            views.setTextViewText(R.id.widget_status, snapshot.freshness)
            views.setTextViewText(R.id.widget_station, snapshot.stationName + " · İstanbul")
            val historyStationLabel = when (snapshot.stationKey) {
                "enka" -> "ENKA BALMUMCU"
                "sisli" -> "ŞİŞLİ"
                else -> "EYÜPSULTAN"
            }
            views.setTextViewText(R.id.widget_history_station_source, "$historyStationLabel · GERÇEK ÖLÇÜMLER")
            views.setTextViewText(R.id.widget_temperature, snapshot.temperature)
            views.setTextViewText(R.id.widget_weather_icon, snapshot.weatherIcon)
            views.setTextViewText(R.id.widget_feels, snapshot.feelsLike)
            views.setTextViewText(R.id.widget_feels_stat, snapshot.feelsLike)
            views.setTextViewText(R.id.widget_feels_stat_range, snapshot.feelsLikeRange)
            views.setTextViewText(R.id.widget_feels_range, snapshot.feelsLikeRange)
            views.setTextViewText(R.id.widget_rain, snapshot.rain)
            views.setTextViewText(R.id.widget_wind, snapshot.wind)
            views.setTextViewText(R.id.widget_wind_direction, snapshot.windDirection)
            views.setTextViewText(R.id.widget_humidity, snapshot.humidity)
            views.setTextViewText(R.id.widget_dew, snapshot.dewPoint)
            views.setTextViewText(R.id.widget_pressure, snapshot.pressure)
            views.setTextViewText(R.id.widget_observed, snapshot.observedAt)
            views.setTextViewText(R.id.widget_sun_times, snapshot.sunTimes)
            views.setTextViewText(R.id.widget_current_brief, snapshot.currentBrief)
            views.setTextViewText(R.id.widget_forecast_headline, snapshot.forecastHeadline)

            val deltaText = snapshot.temperature24hDelta?.let { delta ->
                when {
                    abs(delta) < 0.05 -> "Son 24 saatle aynı sıcaklık"
                    delta > 0 -> "Son 24 saatten ${format(delta)}° daha sıcak"
                    else -> "Son 24 saatten ${format(abs(delta))}° daha soğuk"
                }
            }.orEmpty()
            views.setTextViewText(R.id.widget_24h_delta, deltaText)
            views.setTextViewText(R.id.widget_station_compare, snapshot.temperatureCompare)
            views.setTextViewText(
                R.id.widget_rain_brief,
                snapshot.rainForecastLines.joinToString("\n").ifBlank { "Önümüzdeki beş gün için yağış tahmini bekleniyor." }
            )
            views.setTextViewText(R.id.widget_temperature_brief, snapshot.temperatureNarrative)

            views.setImageViewBitmap(R.id.widget_temp_history_chart, tempChart)
            views.setImageViewBitmap(R.id.widget_rain_history_chart, rainChart)

            val tempBadge = if (snapshot.temperatureMin24h != null && snapshot.temperatureMax24h != null) {
                "24 saatte min ${format(snapshot.temperatureMin24h)} °C · max ${format(snapshot.temperatureMax24h)} °C"
            } else "24 saatlik sıcaklık arşivi birikiyor"
            views.setTextViewText(R.id.widget_temp_minmax, tempBadge)

            val rainBadge = if (snapshot.rainMin24h != null && snapshot.rainMax24h != null) {
                "24 saatte min ${format(snapshot.rainMin24h)} mm · max ${format(snapshot.rainMax24h)} mm / 1 sa"
            } else "24 saatlik yağış arşivi birikiyor"
            views.setTextViewText(R.id.widget_rain_minmax, rainBadge)

            val coverageTemp = if (snapshot.historyCoverageHours >= 23.9) "24 saat" else "${format(snapshot.historyCoverageHours)} saat"
            views.setTextViewText(
                R.id.widget_temp_history_meta,
                "${snapshot.stationName} · ${snapshot.historyCount} kayıt · 30 dk ortalama / min–maks · $coverageTemp arşiv"
            )
            val coverageRain = if (snapshot.rainHistoryCoverageHours >= 23.9) "24 saat" else "${format(snapshot.rainHistoryCoverageHours)} saat"
            views.setTextViewText(
                R.id.widget_rain_history_meta,
                "${snapshot.stationName} · MGM · saatlik kayan 1 saatlik toplam · $coverageRain arşiv"
            )

            setTabState(views, snapshot.stationKey)
            attachActions(context, views, id)
            manager.updateAppWidget(id, views)
        }
    }

    fun showRefreshFailure(context: Context, manager: AppWidgetManager, ids: IntArray, message: String) {
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_dashboard)
            views.setTextViewText(R.id.widget_status, "BAĞLANTI SORUNU")
            views.setTextViewText(R.id.widget_forecast_headline, message)
            views.setTextViewText(R.id.widget_refresh_note, "Bir sonraki ekran açılışında veya ↻ ile yeniden denenecek.")
            attachActions(context, views, id)
            manager.partiallyUpdateAppWidget(id, views)
        }
    }

    private fun setTabState(views: RemoteViews, selected: String) {
        views.setInt(
            R.id.widget_tab_enka,
            "setBackgroundResource",
            if (selected == "enka") R.drawable.widget_station_selected_bg else R.drawable.widget_station_bg
        )
        views.setInt(
            R.id.widget_tab_eyupsultan,
            "setBackgroundResource",
            if (selected == "eyupsultan") R.drawable.widget_station_selected_bg else R.drawable.widget_station_bg
        )
        views.setInt(
            R.id.widget_tab_sisli,
            "setBackgroundResource",
            if (selected == "sisli") R.drawable.widget_station_selected_bg else R.drawable.widget_station_bg
        )
    }

    private fun attachActions(context: Context, views: RemoteViews, id: Int) {
        val refreshIntent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
            action = WeatherWidgetScheduler.MANUAL_REFRESH_ACTION
        }
        val refreshPending = PendingIntent.getBroadcast(
            context, 51_000 + id, refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_refresh, refreshPending)

        fun stationPending(key: String, request: Int): PendingIntent {
            val intent = Intent(context, IstanbulWeatherWidgetReceiver::class.java).apply {
                action = WeatherWidgetScheduler.SELECT_STATION_ACTION
                putExtra(WeatherWidgetScheduler.EXTRA_STATION_KEY, key)
            }
            return PendingIntent.getBroadcast(
                context, request + id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
        views.setOnClickPendingIntent(R.id.widget_tab_enka, stationPending("enka", 53_000))
        views.setOnClickPendingIntent(R.id.widget_tab_eyupsultan, stationPending("eyupsultan", 54_000))
        views.setOnClickPendingIntent(R.id.widget_tab_sisli, stationPending("sisli", 55_000))

        val openPending = PendingIntent.getActivity(
            context, 52_000 + id, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        views.setOnClickPendingIntent(R.id.widget_open_app, openPending)
        views.setOnClickPendingIntent(R.id.widget_temperature, openPending)
    }

    private fun format(value: Double): String =
        String.format(Locale("tr", "TR"), "%.1f", value).replace('.', ',')
}
