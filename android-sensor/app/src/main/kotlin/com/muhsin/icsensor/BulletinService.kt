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
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.MediaPlayer
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Bülten oynatıcısı: metni indirir, seçili Türkçe sesle dosyaya okutur ve MediaPlayer ile çalar.
 * Böylece duraklatma, 10 saniye geri/ileri ve ses perdesini bozmadan hız ayarı yapılabilir.
 * Dosyaya okutma başarısız olursa eski yönteme (doğrudan okuma) döner. SensorService'e dokunmaz.
 */
class BulletinService : Service() {
    enum class State { IDLE, PREPARING, PLAYING, PAUSED, SPEAKING }

    private val executor = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var store: Store
    private var tts: TextToSpeech? = null
    private var player: MediaPlayer? = null
    private var session: MediaSession? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var focusRequest: AudioFocusRequest? = null
    private var pausedByFocus = false
    private var finished = false
    private var text: String = ""
    private var voiceInfo: BulletinAudio.VoiceInfo? = null
    private var triedLocalFallback = false
    private var synthesisHandled = false

    @Volatile var state: State = State.IDLE
        private set
    @Volatile var voiceLabel: String = ""
        private set

    private val attributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    override fun onCreate() {
        super.onCreate()
        store = Store(this)
        instance = this
        session = MediaSession(this, "bulletin").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = resume()
                override fun onPause() = pause()
                override fun onStop() = finish("Durduruldu")
                override fun onSeekTo(pos: Long) = seekTo(pos.toInt())
                override fun onRewind() = seekBy(-10_000)
                override fun onFastForward() = seekBy(10_000)
                override fun onCustomAction(action: String, extras: Bundle?) {
                    when (action) {
                        CUSTOM_BACK -> seekBy(-10_000)
                        CUSTOM_FORWARD -> seekBy(10_000)
                        CUSTOM_SLOWER -> changeSpeed(-1)
                        CUSTOM_FASTER -> changeSpeed(1)
                    }
                }
            })
            isActive = true
        }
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
        val action = intent?.action ?: ACTION_SPEAK
        val idle = player == null && state == State.IDLE
        when (action) {
            ACTION_STOP -> finish(if (idle) null else "Durduruldu")
            ACTION_SPEAK -> when {
                // "Şimdi dinle" çalarken basıldıysa baştan çal.
                player != null -> { seekTo(0); resume() }
                state == State.IDLE -> prepare()
            }
            ACTION_TOGGLE -> when {
                player != null -> if (state == State.PLAYING) pause() else resume()
                state == State.IDLE -> prepare()
            }
            else -> if (idle) {
                // Çalan bülten yokken gelen düğme komutu: servisi açık bırakma.
                finish(null)
            } else when (action) {
                ACTION_BACK -> seekBy(-10_000)
                ACTION_FORWARD -> seekBy(10_000)
                ACTION_SLOWER -> changeSpeed(-1)
                ACTION_FASTER -> changeSpeed(1)
                ACTION_SEEK -> seekTo(intent?.getIntExtra(EXTRA_POSITION, 0) ?: 0)
            }
        }
        return START_NOT_STICKY
    }

    // ---- Hazırlık ----

    private fun prepare() {
        state = State.PREPARING
        finished = false
        triedLocalFallback = false
        synthesisHandled = false
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:bulletin").apply { acquire(MAX_RUN_MS) }
        main.postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS)
        updateNotification()
        // Az önce hazırlanan dosya aynı sesle duruyorsa yeniden indirip okutma.
        val cached = cachedFile()
        if (cached != null) {
            main.post { if (!finished) startPlayer(cached) }
            return
        }
        store.bulletinStatus = "Bülten alınıyor…"
        executor.execute {
            val fetched = try {
                // Sabah için yapay zekânın az önce yazdığı doğal metin varsa o okunur, yoksa şablon.
                HomeAi.bulletinTextFor(this, Bulletin.fetchText())
            } catch (e: Exception) {
                store.bulletinStatus = "Bülten alınamadı (${e.message}); kısa uyarı okunuyor"
                "Günaydın. Bugünün hava bülteni şu an alınamadı. İnternet bağlantısını kontrol et."
            }
            main.post {
                if (finished) return@post
                text = fetched
                initEngine()
            }
        }
    }

    private val prepareTimeout = Runnable {
        if (state == State.PREPARING || state == State.SPEAKING) finish("Süre doldu; bülten hazırlanamadı")
    }

    private fun initEngine() {
        val chosen = store.bulletinVoice.substringBefore('|', "")
        val engine = when {
            chosen.isNotEmpty() && installed(chosen) -> chosen
            installed(GOOGLE_TTS) -> GOOGLE_TTS
            else -> null
        }
        var created: TextToSpeech? = null
        val listener = TextToSpeech.OnInitListener { status ->
            val engineTts = created ?: return@OnInitListener
            if (finished) { engineTts.shutdown(); return@OnInitListener }
            if (status != TextToSpeech.SUCCESS) {
                engineTts.shutdown()
                if (engine != null) initDefaultEngine() else finish("Ses motoru açılamadı")
                return@OnInitListener
            }
            onEngineReady(engineTts, engine ?: engineTts.defaultEngine ?: "")
        }
        created = if (engine != null) TextToSpeech(applicationContext, listener, engine) else TextToSpeech(applicationContext, listener)
        tts = created
    }

    private fun initDefaultEngine() {
        var created: TextToSpeech? = null
        val listener = TextToSpeech.OnInitListener { status ->
            val engineTts = created ?: return@OnInitListener
            if (finished) { engineTts.shutdown(); return@OnInitListener }
            if (status != TextToSpeech.SUCCESS) { engineTts.shutdown(); finish("Ses motoru açılamadı"); return@OnInitListener }
            onEngineReady(engineTts, engineTts.defaultEngine ?: "")
        }
        created = TextToSpeech(applicationContext, listener)
        tts = created
    }

    private fun onEngineReady(engineTts: TextToSpeech, engine: String) {
        val label = engineLabel(engineTts, engine)
        val voices = try { engineTts.voices.orEmpty().map { toInfo(it, engine, label) } } catch (_: Exception) { emptyList() }
        val wanted = voices.firstOrNull { it.id == store.bulletinVoice && it.installed }
        val pick = wanted ?: BulletinAudio.best(voices, isOnline())
        if (pick != null) {
            useVoice(engineTts, pick)
            voiceLabel = if (wanted != null && store.bulletinVoiceLabel.isNotEmpty()) store.bulletinVoiceLabel
            else "Otomatik: " + BulletinAudio.describe(pick, null)
        } else {
            val language = engineTts.setLanguage(TURKISH)
            if (language == TextToSpeech.LANG_MISSING_DATA || language == TextToSpeech.LANG_NOT_SUPPORTED) {
                engineTts.shutdown()
                tts = null
                finish("Telefonda Türkçe ses yok. Uygulamadaki \"Türkçe sesi kontrol et\" düğmesiyle Türkçe sesi indirin.")
                return
            }
            voiceInfo = null
            voiceLabel = "$label · Türkçe"
        }
        engineTts.setSpeechRate(1.0f)
        synthesize(engineTts, voices)
    }

    private fun useVoice(engineTts: TextToSpeech, info: BulletinAudio.VoiceInfo) {
        try { engineTts.voices?.firstOrNull { it.name == info.name }?.let { engineTts.voice = it } } catch (_: Exception) {}
        voiceInfo = info
    }

    private fun synthesize(engineTts: TextToSpeech, voices: List<BulletinAudio.VoiceInfo>) {
        val chunks = Bulletin.speechChunks(text)
        if (chunks.isEmpty()) { finish("Bülten boş geldi"); return }
        val dir = File(cacheDir, "bulletin").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val files = chunks.indices.map { File(dir, "part-$it.wav") }
        engineTts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                if (utteranceId == "part-${chunks.lastIndex}") main.post { mergeAndPlay(files) }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { main.post { synthesisFailed(engineTts, voices) } }
            override fun onError(utteranceId: String?, errorCode: Int) { main.post { synthesisFailed(engineTts, voices) } }
        })
        store.bulletinStatus = "Bülten sese dönüştürülüyor…"
        for (index in chunks.indices) {
            val result = engineTts.synthesizeToFile(chunks[index], Bundle(), files[index], "part-$index")
            if (result != TextToSpeech.SUCCESS) { synthesisFailed(engineTts, voices); return }
        }
    }

    /** İnternetli ses başarısız olursa telefondaki en iyi sesle bir kez daha dener; o da olmazsa doğrudan okur. */
    private fun synthesisFailed(engineTts: TextToSpeech, voices: List<BulletinAudio.VoiceInfo>) {
        if (finished || synthesisHandled) return
        synthesisHandled = true
        try { engineTts.stop() } catch (_: Exception) {}
        val local = BulletinAudio.bestLocal(voices)
        if (!triedLocalFallback && voiceInfo?.network == true && local != null) {
            triedLocalFallback = true
            useVoice(engineTts, local)
            voiceLabel = "Yedek: " + BulletinAudio.describe(local, null) + " (internetli ses açılamadı)"
            synthesisHandled = false
            synthesize(engineTts, voices)
            return
        }
        speakDirect(engineTts)
    }

    private fun mergeAndPlay(files: List<File>) {
        if (finished) return
        executor.execute {
            val out = File(File(cacheDir, "bulletin"), "bulletin.wav")
            val ok = try {
                out.writeBytes(BulletinAudio.mergeWav(files.map { it.readBytes() }))
                files.forEach { it.delete() }
                true
            } catch (_: Exception) {
                false
            }
            main.post {
                if (finished) return@post
                val engineTts = tts
                if (ok) {
                    try { engineTts?.shutdown() } catch (_: Exception) {}
                    tts = null
                    lastFile = out
                    lastFileAt = System.currentTimeMillis()
                    lastVoiceKey = store.bulletinVoice
                    lastVoiceLabel = voiceLabel
                    startPlayer(out)
                } else if (engineTts != null) {
                    speakDirect(engineTts)
                } else {
                    finish("Ses dosyası hazırlanamadı")
                }
            }
        }
    }

    private fun cachedFile(): File? {
        val file = lastFile ?: return null
        if (!file.exists() || System.currentTimeMillis() - lastFileAt > CACHE_MS || lastVoiceKey != store.bulletinVoice) return null
        voiceLabel = lastVoiceLabel
        return file
    }

    // ---- Oynatma ----

    private fun startPlayer(file: File) {
        main.removeCallbacks(prepareTimeout)
        val mp = MediaPlayer()
        try {
            mp.setAudioAttributes(attributes)
            mp.setDataSource(file.absolutePath)
            mp.prepare()
        } catch (e: Exception) {
            mp.release()
            lastFile = null
            finish("Ses dosyası çalınamadı: ${e.message}")
            return
        }
        mp.setOnCompletionListener { finish("Okundu") }
        mp.setOnErrorListener { _, what, _ -> finish("Oynatıcı hata verdi ($what)"); true }
        player = mp
        session?.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, "İstanbul'un havası")
                .putString(MediaMetadata.METADATA_KEY_ARTIST, "Sabah bülteni")
                .putLong(MediaMetadata.METADATA_KEY_DURATION, mp.duration.toLong())
                .build()
        )
        store.bulletinStatus = "Çalıyor"
        resume()
    }

    private fun resume() {
        val mp = player ?: return
        if (!requestFocus()) return
        main.removeCallbacks(pauseTimeout)
        try {
            mp.start()
            applySpeed(mp)
        } catch (_: Exception) {}
        pausedByFocus = false
        state = State.PLAYING
        publish()
    }

    private fun pause() {
        val mp = player ?: return
        try { if (mp.isPlaying) mp.pause() } catch (_: Exception) {}
        state = State.PAUSED
        main.removeCallbacks(pauseTimeout)
        main.postDelayed(pauseTimeout, PAUSE_TIMEOUT_MS)
        publish()
    }

    private val pauseTimeout = Runnable { if (state == State.PAUSED) finish("Uzun süre duraklatıldığı için kapatıldı") }

    private fun seekBy(delta: Int) {
        if (player == null) return
        seekTo(positionMs() + delta)
    }

    private fun seekTo(position: Int) {
        val mp = player ?: return
        val target = position.coerceIn(0, (durationMs() - 200).coerceAtLeast(0))
        try { mp.seekTo(target) } catch (_: Exception) {}
        publish()
    }

    private fun changeSpeed(direction: Int) {
        store.bulletinSpeed = BulletinAudio.stepSpeed(store.bulletinSpeed, direction)
        // Duraklatılmışken hız uygulanırsa bazı telefonlarda çalma kendiliğinden başlar: devam edince uygulanır.
        player?.let { if (state == State.PLAYING) applySpeed(it) }
        publish()
    }

    private fun applySpeed(mp: MediaPlayer) {
        try { mp.playbackParams = mp.playbackParams.setSpeed(BulletinAudio.clampSpeed(store.bulletinSpeed)) } catch (_: Exception) {}
    }

    /** Dosyaya okutma olmazsa eski yol: hız konuşma hızı olarak verilir, oynatıcı düğmeleri bu kez çalışmaz. */
    private fun speakDirect(engineTts: TextToSpeech) {
        if (finished) return
        val chunks = Bulletin.speechChunks(text)
        engineTts.setAudioAttributes(attributes)
        engineTts.setSpeechRate(BulletinAudio.clampSpeed(store.bulletinSpeed))
        requestFocus()
        engineTts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                if (utteranceId == LAST_ID) main.post { finish("Okundu (doğrudan okuma)") }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { main.post { finish("Ses motoru hata verdi") } }
            override fun onError(utteranceId: String?, errorCode: Int) { main.post { finish("Ses motoru hata verdi ($errorCode)") } }
        })
        state = State.SPEAKING
        store.bulletinStatus = "Okunuyor (doğrudan okuma; duraklatma ve 10 sn atlama bu kez yok)"
        publish()
        chunks.forEachIndexed { index, chunk ->
            val id = if (index == chunks.lastIndex) LAST_ID else "part-$index"
            engineTts.speak(chunk, TextToSpeech.QUEUE_ADD, Bundle(), id)
            if (index != chunks.lastIndex) engineTts.playSilentUtterance(450, TextToSpeech.QUEUE_ADD, "pause-$index")
        }
    }

    // ---- Ses odağı ----

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> main.post { if (state == State.PLAYING) pause() }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> main.post { if (state == State.PLAYING) { pause(); pausedByFocus = true } }
            AudioManager.AUDIOFOCUS_GAIN -> main.post { if (pausedByFocus && state == State.PAUSED) resume() }
        }
    }

    private fun requestFocus(): Boolean {
        val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val request = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(focusListener, main)
            .build().also { focusRequest = it }
        return try {
            audio.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_FAILED
        } catch (_: Exception) {
            true
        }
    }

    // ---- Kapanış ----

    /** Tek seferlik kapanış: sesi bırakır, durumu yazar, servisi durdurur. */
    private fun finish(result: String?) {
        if (finished) return
        finished = true
        state = State.IDLE
        main.removeCallbacksAndMessages(null)
        try { tts?.stop(); tts?.shutdown() } catch (_: Exception) {}
        tts = null
        try { player?.release() } catch (_: Exception) {}
        player = null
        focusRequest?.let { req ->
            try { (getSystemService(Context.AUDIO_SERVICE) as AudioManager).abandonAudioFocusRequest(req) } catch (_: Exception) {}
        }
        if (result != null) store.bulletinStatus = "${Bulletin.stampLabel(System.currentTimeMillis())} · $result"
        wakeLock?.let { if (it.isHeld) it.release() }
        session?.setPlaybackState(PlaybackState.Builder().setState(PlaybackState.STATE_STOPPED, 0, 1f).build())
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (!finished) finish("Durduruldu")
        session?.release()
        session = null
        if (instance === this) instance = null
        executor.shutdown()
        super.onDestroy()
    }

    // ---- Bildirim ve medya oturumu ----

    private fun publish() {
        val position = positionMs().toLong()
        val playbackState = when (state) {
            State.PLAYING, State.SPEAKING -> PlaybackState.STATE_PLAYING
            State.PAUSED -> PlaybackState.STATE_PAUSED
            State.PREPARING -> PlaybackState.STATE_BUFFERING
            State.IDLE -> PlaybackState.STATE_STOPPED
        }
        val speed = if (state == State.PLAYING) BulletinAudio.clampSpeed(store.bulletinSpeed) else 0f
        val builder = PlaybackState.Builder()
            .setState(playbackState, position, speed)
            .setActions(
                PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                    PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO or
                    PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD
            )
        if (player != null) {
            builder.addCustomAction(CUSTOM_BACK, "10 sn geri", R.drawable.ic_replay10)
            builder.addCustomAction(CUSTOM_FORWARD, "10 sn ileri", R.drawable.ic_forward10)
            builder.addCustomAction(CUSTOM_SLOWER, "Yavaşlat", R.drawable.ic_slower)
            builder.addCustomAction(CUSTOM_FASTER, "Hızlandır", R.drawable.ic_faster)
        }
        session?.setPlaybackState(builder.build())
        updateNotification()
    }

    private fun serviceIntent(action: String, code: Int): PendingIntent = PendingIntent.getService(
        this, code, Intent(this, BulletinService::class.java).setAction(action),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun action(icon: Int, title: String, intentAction: String, code: Int): Notification.Action =
        Notification.Action.Builder(Icon.createWithResource(this, icon), title, serviceIntent(intentAction, code)).build()

    private fun buildNotification(): Notification {
        val speed = BulletinAudio.speedLabel(store.bulletinSpeed)
        val content = when (state) {
            State.PREPARING, State.IDLE -> "Bülten hazırlanıyor…"
            State.PLAYING -> "Çalıyor · hız $speed"
            State.PAUSED -> "Duraklatıldı · hız $speed"
            State.SPEAKING -> "Okunuyor"
        }
        val open = PendingIntent.getActivity(
            this, 10, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("İstanbul'un havası")
            .setContentText(content)
            .setContentIntent(open)
            .setDeleteIntent(serviceIntent(ACTION_STOP, 11))
            .setOngoing(state != State.PAUSED)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        val style = Notification.MediaStyle()
        session?.let { style.setMediaSession(it.sessionToken) }
        if (player != null) {
            builder.addAction(action(R.drawable.ic_replay10, "10 sn geri", ACTION_BACK, 12))
            if (state == State.PLAYING) builder.addAction(action(R.drawable.ic_pause, "Duraklat", ACTION_TOGGLE, 13))
            else builder.addAction(action(R.drawable.ic_play, "Devam", ACTION_TOGGLE, 13))
            builder.addAction(action(R.drawable.ic_forward10, "10 sn ileri", ACTION_FORWARD, 14))
            builder.addAction(action(R.drawable.ic_slower, "Yavaşlat", ACTION_SLOWER, 15))
            builder.addAction(action(R.drawable.ic_faster, "Hızlandır", ACTION_FASTER, 16))
            style.setShowActionsInCompactView(0, 1, 2)
        } else {
            builder.addAction(action(R.drawable.ic_stop, "Durdur", ACTION_STOP, 17))
            style.setShowActionsInCompactView(0)
        }
        builder.setStyle(style)
        return builder.build()
    }

    private fun updateNotification() {
        if (finished) return
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, buildNotification())
        } catch (_: Exception) {}
    }

    private fun goForeground() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Sabah bülteni okunurken", NotificationManager.IMPORTANCE_LOW)
        )
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    // ---- Yardımcılar ----

    private fun installed(pkg: String): Boolean =
        try { packageManager.getPackageInfo(pkg, 0); true } catch (_: PackageManager.NameNotFoundException) { false }

    private fun isOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    /** Oynatıcı ekranı için anlık konum ve süre. */
    fun positionMs(): Int = try { player?.currentPosition ?: 0 } catch (_: Exception) { 0 }
    fun durationMs(): Int = try { player?.duration ?: 0 } catch (_: Exception) { 0 }

    companion object {
        const val ACTION_SPEAK = "com.muhsin.icsensor.BULLETIN_SPEAK"
        const val ACTION_STOP = "com.muhsin.icsensor.BULLETIN_STOP"
        const val ACTION_TOGGLE = "com.muhsin.icsensor.BULLETIN_TOGGLE"
        const val ACTION_BACK = "com.muhsin.icsensor.BULLETIN_BACK"
        const val ACTION_FORWARD = "com.muhsin.icsensor.BULLETIN_FORWARD"
        const val ACTION_SLOWER = "com.muhsin.icsensor.BULLETIN_SLOWER"
        const val ACTION_FASTER = "com.muhsin.icsensor.BULLETIN_FASTER"
        const val ACTION_SEEK = "com.muhsin.icsensor.BULLETIN_SEEK"
        const val EXTRA_POSITION = "position"
        const val CHANNEL_ID = "bulletin"
        const val TAP_CHANNEL_ID = "bulletin_tap"
        const val TAP_NOTIFICATION_ID = 3
        const val GOOGLE_TTS = "com.google.android.tts"
        private const val CUSTOM_BACK = "back10"
        private const val CUSTOM_FORWARD = "forward10"
        private const val CUSTOM_SLOWER = "slower"
        private const val CUSTOM_FASTER = "faster"
        private const val NOTIFICATION_ID = 2
        private const val LAST_ID = "bulletin-last"
        private const val MAX_RUN_MS = 30 * 60 * 1000L
        private const val PREPARE_TIMEOUT_MS = 4 * 60 * 1000L
        private const val PAUSE_TIMEOUT_MS = 20 * 60 * 1000L
        private const val CACHE_MS = 20 * 60 * 1000L
        val TURKISH: Locale = Locale.forLanguageTag("tr-TR")

        /** Çalışan oynatıcı (ekrandaki düğmeler ve süre çubuğu için). */
        @Volatile var instance: BulletinService? = null
            private set

        @Volatile private var lastFile: File? = null
        @Volatile private var lastFileAt = 0L
        @Volatile private var lastVoiceKey = ""
        @Volatile private var lastVoiceLabel = ""

        fun engineLabel(tts: TextToSpeech, engine: String): String =
            tts.engines.firstOrNull { it.name == engine }?.label ?: when (engine) {
                GOOGLE_TTS -> "Google"
                "com.samsung.SMT" -> "Samsung"
                else -> engine
            }

        fun toInfo(voice: Voice, engine: String, engineLabel: String) = BulletinAudio.VoiceInfo(
            engine = engine,
            engineLabel = engineLabel,
            name = voice.name,
            language = voice.locale.language,
            quality = voice.quality,
            network = voice.isNetworkConnectionRequired,
            installed = !voice.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
        )

        /** Oynatıcıya komut gönderir; servis yoksa başlatır. */
        fun send(context: Context, action: String, configure: Intent.() -> Unit = {}) {
            context.startForegroundService(Intent(context, BulletinService::class.java).setAction(action).apply(configure))
        }
    }
}
