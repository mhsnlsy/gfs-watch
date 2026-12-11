package com.muhsin.icsensor

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Sabah alarmı: önce yarının alarmını kurar, sonra bülteni okuyan servisi başlatır. */
class BulletinReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_ALARM) return
        Bulletin.schedule(context)
        if (!Store(context).bulletinEnabled) return
        try {
            context.startForegroundService(
                Intent(context, BulletinService::class.java).setAction(BulletinService.ACTION_SPEAK)
            )
        } catch (e: Exception) {
            // Sistem arka planda başlatmaya izin vermezse dokunarak dinlenecek bir bildirim bırak.
            Store(context).bulletinStatus = "Sistem bülteni otomatik başlatmaya izin vermedi; bildirime dokunarak dinleyin"
            notifyTapToListen(context)
        }
    }

    private fun notifyTapToListen(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(BulletinService.TAP_CHANNEL_ID, "Sabah bülteni hatırlatması", NotificationManager.IMPORTANCE_DEFAULT)
        )
        val open = PendingIntent.getActivity(
            context, 8, Intent(context, MainActivity::class.java).setAction(MainActivity.ACTION_LISTEN),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = Notification.Builder(context, BulletinService.TAP_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Sabah hava bülteni hazır")
            .setContentText("Dinlemek için dokunun")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        manager.notify(BulletinService.TAP_NOTIFICATION_ID, notification)
    }

    companion object {
        const val ACTION_ALARM = "com.muhsin.icsensor.BULLETIN_ALARM"
    }
}
