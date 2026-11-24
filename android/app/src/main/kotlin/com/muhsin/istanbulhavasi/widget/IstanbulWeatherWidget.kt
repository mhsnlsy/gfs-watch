package com.muhsin.istanbulhavasi.widget

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.glance.text.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.muhsin.istanbulhavasi.MainActivity

class IstanbulWeatherWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: android.content.Context, id: GlanceId) {
        provideContent {
            val state = currentState<Preferences>()
            val size = LocalSize.current
            val expanded = size.height >= 175.dp && size.width >= 150.dp
            val temperature = state[WidgetState.temperature] ?: "—°"
            val feelsLike = state[WidgetState.feelsLike] ?: "—°"
            val rain = state[WidgetState.rain] ?: "— mm"
            val wind = state[WidgetState.wind] ?: "— km/sa"
            val direction = state[WidgetState.windDirection] ?: "Yön —"
            val humidity = state[WidgetState.humidity] ?: "—%"
            val station = state[WidgetState.station] ?: "Eyüpsultan"
            val freshness = state[WidgetState.freshness] ?: "VERİ BEKLENİYOR"
            val observedAt = state[WidgetState.observedAt] ?: "İlk veri bekleniyor"
            val rainForecast = state[WidgetState.rainForecast] ?: "Yağış tahmini bekleniyor."
            val diagnostic = state[WidgetState.diagnostic] ?: "İlk veri alımı için bağlantı bekleniyor."

            Column(
                modifier = GlanceModifier.fillMaxSize()
                    .background(ColorProvider(Color(0xFF0B1D2D)))
                    .padding(12.dp)
                    .clickable(actionStartActivity<MainActivity>())
            ) {
                Row(
                    modifier = GlanceModifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("İSTANBUL HAVASI", style = TextStyle(
                        color = ColorProvider(Color(0xFFF2F7FA)), fontSize = 13.sp,
                        fontWeight = FontWeight.Bold
                    ))
                    Spacer(GlanceModifier.defaultWeight())
                    Text(freshness, style = TextStyle(
                        color = ColorProvider(Color(0xFF8FD8C4)), fontSize = 9.sp,
                        fontWeight = FontWeight.Bold
                    ))
                }
                Text("$station · İstanbul", style = TextStyle(
                    color = ColorProvider(Color(0xFF9BB2C4)), fontSize = 10.sp
                ))
                if (diagnostic.isNotBlank()) {
                    Text(diagnostic, maxLines = 2, style = TextStyle(
                        color = ColorProvider(Color(0xFFFFC66D)), fontSize = 9.sp
                    ))
                }
                Spacer(GlanceModifier.height(5.dp))
                Row(
                    modifier = GlanceModifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(temperature, style = TextStyle(
                        color = ColorProvider(Color(0xFFF7FAFC)), fontSize = 34.sp,
                        fontWeight = FontWeight.Bold
                    ))
                    Spacer(GlanceModifier.width(10.dp))
                    Column(modifier = GlanceModifier.defaultWeight()) {
                        Text("Anlık sıcaklık", style = TextStyle(
                            color = ColorProvider(Color(0xFFD8E5ED)), fontSize = 12.sp
                        ))
                        Text("Hissedilen $feelsLike", style = TextStyle(
                            color = ColorProvider(Color(0xFF9BB2C4)), fontSize = 10.sp
                        ))
                    }
                    Text("🌦", style = TextStyle(fontSize = 22.sp))
                }
                Spacer(GlanceModifier.height(7.dp))
                Row(modifier = GlanceModifier.fillMaxWidth()) {
                    Metric(GlanceModifier.defaultWeight(), "YAĞIŞ", rain, "Son 1 saat")
                    Metric(GlanceModifier.defaultWeight(), "RÜZGÂR", wind, direction)
                    Metric(GlanceModifier.defaultWeight(), "NEM", humidity, "Bağıl nem")
                }

                if (expanded) {
                    Spacer(GlanceModifier.height(8.dp))
                    Text("ÖNÜMÜZDEKİ YAĞIŞ", style = TextStyle(
                        color = ColorProvider(Color(0xFF8FA8BA)), fontSize = 9.sp,
                        fontWeight = FontWeight.Bold
                    ))
                    Text(rainForecast, maxLines = 2, style = TextStyle(
                        color = ColorProvider(Color(0xFFE4EDF3)), fontSize = 11.sp
                    ))
                    Spacer(GlanceModifier.height(8.dp))
                    Text("5 GÜNLÜK SICAKLIK", style = TextStyle(
                        color = ColorProvider(Color(0xFF8FA8BA)), fontSize = 9.sp,
                        fontWeight = FontWeight.Bold
                    ))
                    Spacer(GlanceModifier.height(4.dp))
                    Row(modifier = GlanceModifier.fillMaxWidth()) {
                        for (index in 0 until 5) {
                            val day = state[WidgetState.day(index, "label")] ?: "—"
                            val icon = state[WidgetState.day(index, "icon")] ?: "·"
                            val high = state[WidgetState.day(index, "high")] ?: "—°"
                            val low = state[WidgetState.day(index, "low")] ?: "—°"
                            Column(
                                modifier = GlanceModifier.defaultWeight(),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Text(day, style = TextStyle(
                                    color = ColorProvider(Color(0xFF9BB2C4)), fontSize = 9.sp
                                ))
                                Text(icon, style = TextStyle(fontSize = 14.sp))
                                Text(high, style = TextStyle(
                                    color = ColorProvider(Color(0xFFF2F7FA)), fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold
                                ))
                                Text(low, style = TextStyle(
                                    color = ColorProvider(Color(0xFF9BB2C4)), fontSize = 9.sp
                                ))
                            }
                        }
                    }
                } else {
                    Text(rainForecast, maxLines = 1, style = TextStyle(
                        color = ColorProvider(Color(0xFFD8E5ED)), fontSize = 10.sp
                    ))
                }

                Spacer(GlanceModifier.defaultWeight())
                Row(
                    modifier = GlanceModifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(observedAt, maxLines = 1, style = TextStyle(
                        color = ColorProvider(Color(0xFF8199AA)), fontSize = 8.sp
                    ))
                    Spacer(GlanceModifier.defaultWeight())
                    Text("↻ Yenile",
                        modifier = GlanceModifier.clickable(actionRunCallback<RefreshWidgetAction>()),
                        style = TextStyle(
                            color = ColorProvider(Color(0xFF91D4D8)), fontSize = 9.sp,
                            fontWeight = FontWeight.Bold
                        )
                    )
                }
            }
        }
    }
}

@Composable
private fun Metric(modifier: GlanceModifier, label: String, value: String, detail: String) {
    Column(
        modifier = modifier.padding(end = 4.dp),
        horizontalAlignment = Alignment.Start
    ) {
        Text(label, style = TextStyle(color = ColorProvider(Color(0xFF8FA8BA)), fontSize = 9.sp))
        Text(value, maxLines = 1, style = TextStyle(
            color = ColorProvider(Color(0xFFF2F7FA)), fontSize = 12.sp,
            fontWeight = FontWeight.Bold
        ))
        Text(detail, maxLines = 1, style = TextStyle(
            color = ColorProvider(Color(0xFF9BB2C4)), fontSize = 8.sp
        ))
    }
}
