package com.muhsin.istanbulhava;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class WidgetRenderer {
    private static final String PREFS = "istanbul_weather_widget";
    private WidgetRenderer() {}
    public static void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        updateSmall(context, manager, manager.getAppWidgetIds(new ComponentName(context, WeatherWidgetProvider.class)));
        updateWide(context, manager, manager.getAppWidgetIds(new ComponentName(context, WeatherWideWidgetProvider.class)));
        updateDashboard(context, manager, manager.getAppWidgetIds(new ComponentName(context, WeatherDashboardWidgetProvider.class)));
        updateLive(context, manager, manager.getAppWidgetIds(new ComponentName(context, WeatherLiveWidgetProvider.class)));
    }
    public static void updateSmall(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, build(context, false));
    }
    public static void updateWide(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, build(context, true));
    }
    public static void updateDashboard(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) {
            SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_weather_dashboard);
            v.setTextViewText(R.id.widget_source, p.getString("dashboard_source", "İSTANBUL · CANLI GÖZLEM"));
            v.setTextViewText(R.id.widget_comparison, p.getString("dashboard_comparison", "Sıcaklık karşılaştırması bekleniyor"));
            v.setTextViewText(R.id.widget_current_rain, p.getString("dashboard_current_rain", "MGM Eyüpsultan yağış ölçümü bekleniyor"));
            v.setTextViewText(R.id.widget_dry_window, p.getString("dashboard_dry_window", "MeteoPT GFS yağış aralığı hesaplanıyor"));
            v.setTextViewText(R.id.widget_heavy_rain, p.getString("dashboard_heavy_rain", "Kuvvetli yağış tahmini bekleniyor"));
            v.setTextViewText(R.id.widget_dashboard_updated, p.getString("dashboard_updated", "Ölçüm zamanı bekleniyor"));
            Intent open = new Intent(context, MainActivity.class);
            PendingIntent pi = PendingIntent.getActivity(context, 4303, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(R.id.widget_root, pi);
            manager.updateAppWidget(id, v);
        }
    }
    public static void updateLive(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, buildLive(context));
    }
    private static RemoteViews buildLive(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_weather_live);
        String temp=p.getString("temperature","--°"), station=p.getString("station","Canlı gözlem bekleniyor");
        String feels=p.getString("feels_like","--"), feelsRange=p.getString("feels_like_range","");
        String icon=p.getString("weather_icon","☁️");
        String rain=p.getString("rain_now","--"), wind=p.getString("wind","--"), dir=p.getString("wind_direction","--");
        String humidity=p.getString("humidity","--"), pressure=p.getString("pressure","--"), dew=p.getString("dew_point_live","--");
        String message=p.getString("important_message","Canlı gözlem bekleniyor");
        String rainHours=p.getString("rain_hours_lines","Yağış tahmini bekleniyor.");
        String fiveDay=p.getString("five_day_lines","5 günlük sıcaklık tahmini bekleniyor.");
        String age=p.getString("observation_age","Ölçüm zamanı yok");
        String compareSisli=p.getString("compare_sisli",""), compare24h=p.getString("compare_24h","");
        String sunrise=p.getString("sunrise","--:--"), sunset=p.getString("sunset","--:--");
        String skyStatus=p.getString("sky_status","");
        boolean stationStale=p.getBoolean("station_stale",true), forecastStale=p.getBoolean("data_stale",false);
        long observed=p.getLong("last_successful_fetch_at",0L);
        v.setTextViewText(R.id.widget_live_status, stationStale?"ESKİ":"CANLI ÖLÇÜM");
        v.setTextViewText(R.id.widget_live_station, station);
        v.setTextViewText(R.id.widget_live_temperature, temp);
        v.setTextViewText(R.id.widget_live_icon, icon);
        v.setTextViewText(R.id.widget_live_feels, feels);
        v.setTextViewText(R.id.widget_live_feels_range, feelsRange);
        v.setTextViewText(R.id.widget_live_rain, rain+" mm");
        v.setTextViewText(R.id.widget_live_wind, wind+" km/sa");
        v.setTextViewText(R.id.widget_live_wind_dir, "Yön "+dir);
        v.setTextViewText(R.id.widget_live_humidity, humidity+"%");
        v.setTextViewText(R.id.widget_live_dew, dew);
        v.setTextViewText(R.id.widget_live_pressure, pressure+" hPa");
        v.setTextViewText(R.id.widget_live_sun, "Gün doğumu "+sunrise+" · Gün batımı "+sunset);
        v.setTextViewText(R.id.widget_live_sky_status, skyStatus.isEmpty()?"Gözlem bekleniyor":skyStatus);
        v.setTextViewText(R.id.widget_live_message, message);
        v.setTextViewText(R.id.widget_live_rain_hours, rainHours);
        v.setTextViewText(R.id.widget_live_five_day, fiveDay);
        if (compareSisli.isEmpty()) {
            v.setViewVisibility(R.id.widget_live_compare_sisli, android.view.View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_live_compare_sisli, android.view.View.VISIBLE);
            v.setTextViewText(R.id.widget_live_compare_sisli, compareSisli);
        }
        if (compare24h.isEmpty()) {
            v.setViewVisibility(R.id.widget_live_compare_24h, android.view.View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_live_compare_24h, android.view.View.VISIBLE);
            v.setTextViewText(R.id.widget_live_compare_24h, compare24h);
        }
        String updated=observed>0?new SimpleDateFormat("HH:mm",Locale.forLanguageTag("tr-TR")).format(new Date(observed)):"--:--";
        v.setTextViewText(R.id.widget_live_updated,(stationStale?"Son gözlem · ":"Son ölçüm · ")+updated+" · "+age+(forecastStale?" · GFS önbellek":""));
        Intent open=new Intent(context,MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending=PendingIntent.getActivity(context,5202,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root,pending);
        return v;
    }
    private static RemoteViews build(Context context, boolean wide) {
        SharedPreferences p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(context.getPackageName(), wide ? R.layout.widget_weather_wide : R.layout.widget_weather_small);
        String temp=p.getString("temperature","--°"), station=p.getString("station","Canlı gözlem bekleniyor");
        String rain=p.getString("rain_now","--"), wind=p.getString("wind","--"), dir=p.getString("wind_direction","--");
        String humidity=p.getString("humidity","--"), pressure=p.getString("pressure","--"), dew=p.getString("dew_point","--");
        String rain6=p.getString("rain_6h_observed","--"), daily=p.getString("rain_daily_observed","--");
        String message=p.getString("important_message","Canlı gözlem bekleniyor");
        String age=p.getString("observation_age","Ölçüm zamanı yok");
        boolean stationStale=p.getBoolean("station_stale",true), forecastStale=p.getBoolean("data_stale",false);
        long observed=p.getLong("last_successful_fetch_at",0L);
        v.setTextViewText(R.id.widget_source,station+(stationStale?" · ESKİ":" · CANLI"));
        v.setTextViewText(R.id.widget_temperature,temp);
        String updated=observed>0?new SimpleDateFormat("HH:mm",Locale.forLanguageTag("tr-TR")).format(new Date(observed)):"--:--";
        v.setTextViewText(R.id.widget_updated,(stationStale?"SON GÖZLEM · ":"ÖLÇÜM · ")+age+" · "+updated+(forecastStale?" · GFS önbellek":""));
        if(wide){
            v.setTextViewText(R.id.widget_model,"CANLI İSTASYON GÖZLEMİ");
            v.setTextViewText(R.id.widget_rain_forecast,message);
            v.setTextViewText(R.id.widget_rain_now,"Yağış · "+rain+" mm/1s  |  Nem · "+humidity+"%");
            v.setTextViewText(R.id.widget_wind,"Rüzgâr · "+wind+" km/sa "+dir+"  |  Basınç · "+pressure+" hPa");
        }else{
            v.setTextViewText(R.id.widget_detail,"Yağış "+rain+" mm/1s · Nem "+humidity+"%");
            v.setTextViewText(R.id.widget_extra,"Rüzgâr "+wind+" km/sa "+dir+" · Basınç "+pressure+" hPa");
        }
        Intent open=new Intent(context,MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending=PendingIntent.getActivity(context,wide?4202:2202,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root,pending);
        return v;
    }
}