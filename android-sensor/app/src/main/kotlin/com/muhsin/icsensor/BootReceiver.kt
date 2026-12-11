package com.muhsin.icsensor

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Telefon yeniden başlayınca veya uygulama güncellenince, çalışıyorduysa köprüyü tekrar başlatır:
 * kısa bir bekleyişten sonra hemen bir ölçüm alıp gönderir, 30 dakika o andan sayılır.
 * Her durumda sesli bültenin alarmını da yeniden kurar (saat veya saat dilimi değişince de).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        try {
            Bulletin.schedule(context)
        } catch (_: Exception) {
            // Alarm kurulamazsa uygulama açıldığında yeniden denenir.
        }
        val action = intent.action
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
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
