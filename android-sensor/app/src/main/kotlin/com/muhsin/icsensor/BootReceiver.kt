package com.muhsin.icsensor

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Telefon yeniden başlayınca veya uygulama güncellenince, çalışıyorduysa köprüyü tekrar başlatır:
 * kısa bir bekleyişten sonra hemen bir ölçüm alıp gönderir, 30 dakika o andan sayılır.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (!Store(context).running) return
        try {
            context.startForegroundService(
                Intent(context, SensorService::class.java).setAction(SensorService.ACTION_BOOT)
            )
        } catch (_: Exception) {
            // Sistem kısıtlarsa kullanıcı uygulamayı açıp "Başlat"a basabilir.
        }
    }
}
