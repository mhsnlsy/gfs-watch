package com.muhsin.istanbulhavasi.widget
import androidx.datastore.preferences.core.stringPreferencesKey
object WidgetState {
    val temperature = stringPreferencesKey("temperature")
    val feelsLike = stringPreferencesKey("feels_like")
    val rain = stringPreferencesKey("rain")
    val wind = stringPreferencesKey("wind")
    val windDirection = stringPreferencesKey("wind_direction")
    val humidity = stringPreferencesKey("humidity")
    val station = stringPreferencesKey("station")
    val freshness = stringPreferencesKey("freshness")
    val observedAt = stringPreferencesKey("observed_at")
    val rainForecast = stringPreferencesKey("rain_forecast")
    val diagnostic = stringPreferencesKey("diagnostic")
    fun day(index: Int, field: String) = stringPreferencesKey("day_" + index + "_" + field)
}
