package com.muhsin.icsensor

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Bülteni indirip telefonun Türkçe sesiyle (önce Google sesi, yoksa varsayılan motor) okur.
 * Kısa ömürlü ön plan servisidir: okuma bitince kendini kapatır. SensorService'e dokunmaz.
 */
class BulletinService : Service() {
    private val executor = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var store: Store
    private var tts: TextToSpeech? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var focusRequest: AudioFocusRequest? = null
    private var busy = false
    private var finished = false

    override fun onCreate() {
        super.onCreate()
        store = Store(this)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            goForeground()
        } catch (e: Exception) {
            store.bulletinStatus = "Bülten başlatılamadı: ${e.message}"
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_STOP) {
            finish(null)
            return START_NOT_STICKY
        }
        if (busy) return START_NOT_STICKY
        busy = true
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:bulletin").apply { acquire(MAX_RUN_MS) }
        // Ağ sorunu ya da bozuk bir ses motoru servisi asılı bırakmasın.
        main.postDelayed({ finish("Süre doldu; okuma yarıda kesildi") }, MAX_RUN_MS)
        store.bulletinStatus = "Bülten alınıyor…"
        executor.execute {
            val text = try {
                Bulletin.fetchText()
            } catch (e: Exception) {
                store.bulletinStatus = "Bülten alınamadı (${e.message}); kısa uyarı okunuyor"
                "Günaydın. Bugünün hava bülteni şu an alınamadı. İnternet bağlantısını kontrol et."
            }
            main.post { startSpeaking(text) }
        }
        return START_NOT_STICKY
    }

    private fun startSpeaking(text: String) {
        val google = "com.google.android.tts"
        val hasGoogle = try { packageManager.getPackageInfo(google, 0); true } catch (_: PackageManager.NameNotFoundException) { false }
        initEngine(if (hasGoogle) google else null, text, allowFallback = hasGoogle)
    }

    private fun initEngine(engine: String?, text: String, allowFallback: Boolean) {
        var created: TextToSpeech? = null
        val listener = TextToSpeech.OnInitListener { status ->
            val engineTts = created ?: return@OnInitListener
            if (finished) { engineTts.shutdown(); return@OnInitListener }
            val language = if (status == TextToSpeech.SUCCESS) engineTts.setLanguage(TURKISH) else TextToSpeech.ERROR
            val ok = status == TextToSpeech.SUCCESS &&
                language != TextToSpeech.LANG_MISSING_DATA && language != TextToSpeech.LANG_NOT_SUPPORTED
            if (!ok) {
                engineTts.shutdown()
                if (allowFallback) {
                    initEngine(null, text, allowFallback = false)
                } else {
                    finish("Telefonda Türkçe ses yok. Ayarlar'da Türkçe metin okuma sesini indirin (uygulamadaki \"Türkçe sesi kontrol et\" düğmesi).")
                }
                return@OnInitListener
            }
            speak(engineTts, text)
        }
        created = if (engine != null) TextToSpeech(applicationContext, listener, engine) else TextToSpeech(applicationContext, listener)
        tts = created
    }

    private fun speak(engineTts: TextToSpeech, text: String) {
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        engineTts.setAudioAttributes(attributes)
        engineTts.setSpeechRate(0.95f)
        requestFocus(attributes)
        val chunks = Bulletin.speechChunks(text)
        engineTts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                if (utteranceId == LAST_ID) main.post { finish("Okundu") }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                main.post { finish("Ses motoru hata verdi") }
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
                main.post { finish("Ses motoru hata verdi ($errorCode)") }
            }
        })
        store.bulletinStatus = "Okunuyor…"
        val params = Bundle()
        chunks.forEachIndexed { index, chunk ->
            val id = if (index == chunks.lastIndex) LAST_ID else "part-$index"
            engineTts.speak(chunk, TextToSpeech.QUEUE_ADD, params, id)
            if (index != chunks.lastIndex) engineTts.playSilentUtterance(450, TextToSpeech.QUEUE_ADD, "pause-$index")
        }
        if (chunks.isEmpty()) finish("Bülten boş geldi")
    }

    private fun requestFocus(attributes: AudioAttributes) {
        val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .build()
        focusRequest = request
        try { audio.requestAudioFocus(request) } catch (_: Exception) {}
    }

    /** Tek seferlik kapanış: sesi bırakır, durumu yazar, servisi durdurur. */
    private fun finish(result: String?) {
        if (finished) return
        finished = true
        main.removeCallbacksAndMessages(null)
        try { tts?.stop(); tts?.shutdown() } catch (_: Exception) {}
        tts = null
        focusRequest?.let { req ->
            try { (getSystemService(Context.AUDIO_SERVICE) as AudioManager).abandonAudioFocusRequest(req) } catch (_: Exception) {}
        }
        if (result != null) store.bulletinStatus = "${Bulletin.stampLabel(System.currentTimeMillis())} · $result"
        wakeLock?.let { if (it.isHeld) it.release() }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (!finished) finish("Durduruldu")
        executor.shutdown()
        super.onDestroy()
    }

    private fun goForeground() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Sabah bülteni okunurken", NotificationManager.IMPORTANCE_LOW)
        )
        val stop = PendingIntent.getService(
            this, 9, Intent(this, BulletinService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Sabah hava bülteni")
            .setContentText("İstanbul'un havası okunuyor")
            .addAction(Notification.Action.Builder(null, "Durdur", stop).build())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    companion object {
        const val ACTION_SPEAK = "com.muhsin.icsensor.BULLETIN_SPEAK"
        const val ACTION_STOP = "com.muhsin.icsensor.BULLETIN_STOP"
        const val CHANNEL_ID = "bulletin"
        const val TAP_CHANNEL_ID = "bulletin_tap"
        const val TAP_NOTIFICATION_ID = 3
        private const val NOTIFICATION_ID = 2
        private const val LAST_ID = "bulletin-last"
        private const val MAX_RUN_MS = 5 * 60 * 1000L
        private val TURKISH: Locale = Locale.forLanguageTag("tr-TR")
    }
}
