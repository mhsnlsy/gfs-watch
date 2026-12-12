package com.muhsin.icsensor

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.TimePickerDialog
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.Switch
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/** Tek ekranlı ayar ve durum arayüzü (bilerek kod ile kurulur; XML düzeni ve ek bağımlılık yok). */
@SuppressLint("MissingPermission")
class MainActivity : Activity() {
    private lateinit var store: Store
    private lateinit var urlField: EditText
    private lateinit var tokenField: EditText
    private lateinit var sensorText: TextView
    private lateinit var barometerText: TextView
    private lateinit var barometer: Barometer
    private lateinit var statusText: TextView
    private lateinit var toggleButton: Button
    private lateinit var bulletinSwitch: Switch
    private lateinit var bulletinTimeButton: Button
    private lateinit var bulletinText: TextView
    private lateinit var playerText: TextView
    private lateinit var playerSeek: SeekBar
    private lateinit var playButton: Button
    private lateinit var speedText: TextView
    private lateinit var voiceText: TextView
    private var previewTts: TextToSpeech? = null
    private var seeking = false
    private val playerTick = object : Runnable {
        override fun run() {
            updatePlayer()
            // İndirme ve yapay zekâ durumu iki saniyede bir yenilenir.
            if (++aiTickCount % 4 == 0) refreshAi()
            handler.postDelayed(this, 500)
        }
    }
    private lateinit var botSwitch: Switch
    private lateinit var aiSwitch: Switch
    private lateinit var aiBulletinSwitch: Switch
    private lateinit var aiText: TextView
    private lateinit var aiDownloadButton: Button
    private lateinit var aiQuestionField: EditText
    private lateinit var aiTestButton: Button
    private lateinit var aiTestText: TextView
    private var aiTesting = false
    private var aiTickCount = 0
    private lateinit var botText: TextView
    private lateinit var gnssButton: Button
    private lateinit var gnssText: TextView
    private var gnssProbe: GnssProbe? = null
    private val handler = Handler(Looper.getMainLooper())
    private var scanning = false

    private val prefsListener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> runOnUiThread { refresh() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        barometer = Barometer(this)
        setContentView(buildUi())
        Bulletin.schedule(this)
        refresh()
        handleListenIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleListenIntent(intent)
    }

    /** "Dinlemek için dokunun" bildiriminden gelindiyse bülteni hemen okut. */
    private fun handleListenIntent(intent: Intent?) {
        if (intent?.action != ACTION_LISTEN) return
        intent.action = null
        listenNow()
    }

    override fun onResume() {
        super.onResume()
        store.prefs.registerOnSharedPreferenceChangeListener(prefsListener)
        refresh()
        handler.post(playerTick)
    }

    override fun onPause() {
        store.prefs.unregisterOnSharedPreferenceChangeListener(prefsListener)
        handler.removeCallbacks(playerTick)
        saveFields()
        super.onPause()
    }

    override fun onDestroy() {
        gnssProbe?.cancel()
        gnssProbe = null
        previewTts?.shutdown()
        previewTts = null
        super.onDestroy()
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private fun label(text: String, bold: Boolean = false, size: Float = 14f) = TextView(this).apply {
        this.text = text
        textSize = size
        if (bold) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(10), 0, dp(4))
    }

    private fun button(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    /** Görünümleri yan yana, eşit genişlikte dizer. */
    private fun row(vararg views: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        for (view in views) addView(view, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
    }

    private fun buildUi(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(24), dp(18), dp(24))
        }
        column.addView(label("Sensör Köprüsü", bold = true, size = 22f))
        column.addView(label("Yaklaşık 30 dakikada bir Xiaomi LYWSD03MMC termometresini (seçildiyse) Bluetooth ile, telefonun kendi barometresini (varsa) de doğrudan okur ve siteye gönderir. Basınç, sitedeki Balkon istasyonunda görünür. Telefon şarjda ve internete bağlı kalmalı. Ayrıca her sabah hava bültenini sesli okuyabilir ve Telegram ev botuna evin durumunu verir (aşağıda)."))

        column.addView(label("Gönderim adresi", bold = true))
        urlField = EditText(this).apply {
            setText(store.url)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
        }
        column.addView(urlField)

        column.addView(label("Gönderim anahtarı", bold = true))
        tokenField = EditText(this).apply {
            setText(store.token)
            hint = "Size verilen anahtarı yapıştırın"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
        }
        column.addView(tokenField)

        column.addView(label("Barometre (Balkon basıncı)", bold = true))
        barometerText = TextView(this).apply { textSize = 15f }
        column.addView(barometerText)

        column.addView(label("Termometre (isteğe bağlı)", bold = true))
        sensorText = TextView(this).apply { textSize = 15f }
        column.addView(sensorText)
        column.addView(button("1. İzinleri ver") { requestPermissionsIfNeeded() })
        column.addView(button("2. Sensörü ara ve seç") { startScan() })
        column.addView(button("3. Pil kısıtlamasını kaldır (önerilir)") { requestBatteryExemption() })
        toggleButton = button("4. Başlat") { toggleRunning() }
        column.addView(toggleButton)
        column.addView(button("Şimdi oku ve gönder") { runNow() })

        column.addView(label("Durum", bold = true))
        statusText = TextView(this).apply { textSize = 15f }
        column.addView(statusText)

        column.addView(label("Sesli sabah bülteni", bold = true, size = 18f))
        column.addView(label("Her gün seçtiğiniz saatte sitedeki İstanbul hava bültenini (Balkon ölçümü, bugünün yağışı, model değişiklikleri, uyarılar) telefonun Türkçe sesiyle okur. Basınç gönderiminden bağımsızdır."))
        bulletinSwitch = Switch(this).apply {
            text = "Her sabah oku"
            textSize = 15f
            setOnCheckedChangeListener { _, checked ->
                if (checked == store.bulletinEnabled) return@setOnCheckedChangeListener
                store.bulletinEnabled = checked
                Bulletin.schedule(this@MainActivity)
                if (checked) askNotificationPermission()
                refresh()
            }
        }
        column.addView(bulletinSwitch)
        bulletinTimeButton = button("Saat") { pickBulletinTime() }
        column.addView(bulletinTimeButton)
        bulletinText = TextView(this).apply { textSize = 15f }
        column.addView(bulletinText)

        column.addView(label("Oynatıcı", bold = true))
        playerText = TextView(this).apply { textSize = 15f }
        column.addView(playerText)
        playerSeek = SeekBar(this).apply {
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {}
                override fun onStartTrackingTouch(bar: SeekBar) { seeking = true }
                override fun onStopTrackingTouch(bar: SeekBar) {
                    seeking = false
                    if ((BulletinService.instance?.durationMs() ?: 0) > 0) {
                        sendPlayer(BulletinService.ACTION_SEEK) { putExtra(BulletinService.EXTRA_POSITION, bar.progress) }
                    }
                }
            })
        }
        column.addView(playerSeek)
        playButton = button("▶ Dinle") { sendPlayer(BulletinService.ACTION_TOGGLE) }
        column.addView(row(
            button("10 sn geri") { sendPlayer(BulletinService.ACTION_BACK) },
            playButton,
            button("10 sn ileri") { sendPlayer(BulletinService.ACTION_FORWARD) }
        ))
        speedText = TextView(this).apply {
            textSize = 16f
            gravity = Gravity.CENTER
        }
        column.addView(row(
            button("Yavaşlat") { changeSpeed(-1) },
            speedText,
            button("Hızlandır") { changeSpeed(1) }
        ))
        column.addView(button("Durdur") { sendPlayer(BulletinService.ACTION_STOP) })

        column.addView(label("Ses", bold = true))
        voiceText = TextView(this).apply { textSize = 15f }
        column.addView(voiceText)
        column.addView(row(
            button("Ses seç") { pickVoice() },
            button("Sesi dene") { previewVoice() }
        ))
        column.addView(button("Türkçe ses indir / ayarlar") { openTtsSettings() })

        column.addView(label("Telegram ev botu", bold = true, size = 18f))
        column.addView(label("Dışarıdayken Telegram'dan \"ev\" yazınca iç ve dış sıcaklık, nem ve elektrik durumu gelir. Uygulama bunun için yaklaşık 30 saniyede bir sunucuya şarj durumunu bildirir. Kamera kullanılmaz."))
        botSwitch = Switch(this).apply {
            text = "Ev botu açık"
            textSize = 15f
            setOnCheckedChangeListener { _, checked ->
                if (checked == store.homeBotEnabled) return@setOnCheckedChangeListener
                store.homeBotEnabled = checked
                if (checked) refreshService()
                refresh()
            }
        }
        column.addView(botSwitch)
        botText = TextView(this).apply { textSize = 15f }
        column.addView(botText)

        column.addView(label("Yerel yapay zekâ", bold = true, size = 18f))
        column.addView(label("Telefon, internetsiz çalışan küçük bir yapay zekâ modeliyle (${HomeAiMath.MODEL_NAME}, ücretsiz) Telegram'daki sorularını cevaplar: " +
            "özel sohbette düz yazman yeter (\"Yarın şemsiye alayım mı?\"), grupta /sor ile sor. /es İspanyolca sohbeti başlatır; sürdürmek için cevaba yanıt ver. " +
            "Sabah bültenini de daha doğal bir dille okuyabilir. Kısa bir cevap yaklaşık 10-30 saniye sürer. Model bir kez Wi-Fi ile indirilir (${HomeAi.gb(HomeAiMath.MODEL_BYTES)}). " +
            "Telefon şarjda kalmalı; yapay zekâ çalışırken telefon biraz ısınabilir."))
        aiDownloadButton = button("Modeli indir (${HomeAi.gb(HomeAiMath.MODEL_BYTES)}, Wi-Fi)") { downloadModel() }
        column.addView(aiDownloadButton)
        aiSwitch = Switch(this).apply {
            text = "Yapay zekâ açık (Telegram soruları)"
            textSize = 15f
            setOnCheckedChangeListener { _, checked ->
                if (checked == store.aiEnabled) return@setOnCheckedChangeListener
                if (checked && !HomeAi.modelReady(this@MainActivity)) {
                    isChecked = false
                    toast("Önce modeli indirin.")
                    return@setOnCheckedChangeListener
                }
                store.aiEnabled = checked
                if (checked) {
                    if (!store.running) toast("Köprü durdurulmuş; çalışması için Başlat'a basın.")
                    refreshService()
                } else {
                    HomeAi.stop()
                }
                refresh()
            }
        }
        column.addView(aiSwitch)
        aiBulletinSwitch = Switch(this).apply {
            text = "Sabah bültenini yapay zekâ yazsın"
            textSize = 15f
            setOnCheckedChangeListener { _, checked -> store.aiBulletin = checked }
        }
        column.addView(aiBulletinSwitch)
        aiText = TextView(this).apply { textSize = 15f }
        column.addView(aiText)
        aiQuestionField = EditText(this).apply {
            setText("Yarın şemsiye alayım mı?")
            inputType = InputType.TYPE_CLASS_TEXT
        }
        column.addView(aiQuestionField)
        aiTestButton = button("Telefonun yapay zekâsına sor (dene)") { testAi() }
        column.addView(aiTestButton)
        aiTestText = TextView(this).apply { textSize = 15f }
        column.addView(aiTestText)

        column.addView(label("Uydu testi", bold = true, size = 18f))
        column.addView(label("Telefonun GPS çipinin ham uydu ölçümü verip vermediğini 5 dakikada sınar: L1 ve L5 taşıyıcı faz, ikinci frekans ve hangi uydu sistemlerini gördüğü. Havadaki su buharı ve iyonosfer ölçümü bunlara bağlı. Test sırasında telefonu balkona ya da açık bir pencerenin önüne koyun ve bu ekranı açık bırakın. Konum izni ister; sonuç siteye de gönderilir."))
        gnssButton = button("Uydu testini başlat (5 dakika)") { toggleGnssTest() }
        column.addView(gnssButton)
        gnssText = TextView(this).apply { textSize = 15f }
        column.addView(gnssText)

        return ScrollView(this).apply { addView(column) }
    }

    private fun saveFields() {
        if (!::urlField.isInitialized) return
        store.url = urlField.text.toString().trim()
        store.token = tokenField.text.toString().trim()
    }

    private fun refresh() {
        barometerText.text = if (!barometer.available) "Bu telefonda barometre yok; basınç gönderilemez."
        else "Var: ${barometer.sensorName}" + store.pressureStatus.let { if (it.isEmpty()) "" else "\nSon okuma: $it" }
        sensorText.text = if (store.address.isEmpty()) "Seçilmedi" + (if (barometer.available) " (yalnızca basınç gönderilir)" else "")
        else "${store.deviceName.ifEmpty { "Sensör" }} (${store.address})"
        val pending = store.pendingCount
        statusText.text = store.status + if (pending > 0) "\nGönderilmeyi bekleyen ölçüm: $pending" else ""
        toggleButton.text = if (store.running) "4. Durdur" else "4. Başlat"
        bulletinSwitch.isChecked = store.bulletinEnabled
        bulletinTimeButton.text = "Okuma saati: ${Bulletin.clockLabel(store.bulletinHour, store.bulletinMinute)} (değiştir)"
        val next = store.bulletinNext
        val lines = ArrayList<String>()
        lines += if (store.bulletinEnabled && next > 0) "Sonraki okuma: ${Bulletin.stampLabel(next)}" else "Kapalı"
        if (store.bulletinStatus.isNotEmpty()) lines += "Son durum: ${store.bulletinStatus}"
        bulletinText.text = lines.joinToString("\n")
        speedText.text = "Hız ${BulletinAudio.speedLabel(store.bulletinSpeed)}"
        voiceText.text = if (store.bulletinVoice.isEmpty()) "Otomatik: telefondaki en doğal Türkçe ses"
        else "Seçili: ${store.bulletinVoiceLabel.ifEmpty { store.bulletinVoice.substringAfter('|') }}"
        updatePlayer()
        botSwitch.isChecked = store.homeBotEnabled
        val botLines = ArrayList<String>()
        botLines += if (!store.homeBotEnabled) "Kapalı" else if (!store.running) "Köprü durdurulmuş; çalışması için Başlat'a basın." else "Açık"
        if (store.botStatus.isNotEmpty()) botLines += "Son yoklama: ${store.botStatus}"
        botText.text = botLines.joinToString("\n")
        refreshAi()
        if (gnssProbe?.running != true) {
            gnssButton.text = "Uydu testini başlat (5 dakika)"
            gnssText.text = store.gnssResult.ifEmpty { "Henüz test yapılmadı." }
        }
    }

    // ---- Yerel yapay zekâ ----

    private fun refreshAi() {
        if (!::aiText.isInitialized) return
        val ready = HomeAi.modelReady(this)
        val download = HomeAi.downloadState(this)
        aiDownloadButton.visibility = if (ready) View.GONE else View.VISIBLE
        aiDownloadButton.text = if (store.aiDownloadId > 0) "İndirmeyi yeniden başlat" else "Modeli indir (${HomeAi.gb(HomeAiMath.MODEL_BYTES)}, Wi-Fi)"
        aiSwitch.isChecked = store.aiEnabled
        aiBulletinSwitch.isChecked = store.aiBulletin
        val lines = ArrayList<String>()
        lines += "Model: $download"
        lines += when {
            !store.aiEnabled -> "Kapalı"
            !store.running -> "Köprü durdurulmuş; çalışması için Başlat'a basın."
            HomeAi.busy.isNotEmpty() -> "Çalışıyor: ${HomeAi.busy}"
            else -> "Açık"
        }
        if (store.aiStatus.isNotEmpty()) lines += "Durum: ${store.aiStatus}"
        if (store.aiLast.isNotEmpty()) lines += "Son soru: ${store.aiLast}"
        if (store.aiBulletin && store.aiBulletinStatus.isNotEmpty()) lines += "Bülten: ${store.aiBulletinStatus}"
        aiText.text = lines.joinToString("\n")
        aiTestButton.isEnabled = ready && !aiTesting
        aiTestButton.text = if (aiTesting) "Düşünüyor…" else "Telefonun yapay zekâsına sor (dene)"
    }

    private fun downloadModel() {
        val problem = try { HomeAi.startDownload(this) } catch (e: Exception) { "İndirme başlatılamadı: ${e.message}" }
        toast(problem ?: "İndirme başladı. Wi-Fi'ye bağlı kalın; bildirimden izleyebilirsiniz.")
        refreshAi()
    }

    private fun testAi() {
        val question = aiQuestionField.text.toString().trim()
        if (question.isEmpty() || aiTesting) return
        aiTesting = true
        aiTestText.text = "Düşünüyor… İlk soruda model belleğe yüklenir, bu bir dakika kadar sürebilir."
        refreshAi()
        val system = store.aiAskSystem.ifEmpty { HomeAiMath.ASK_SYSTEM_DEFAULT }
        Thread {
            val answer = try { HomeAi.tryQuestion(this, system, question) } catch (e: Throwable) { "Hata: ${e.message}" }
            runOnUiThread {
                aiTesting = false
                aiTestText.text = answer
                refreshAi()
            }
        }.apply { isDaemon = true }.start()
    }

    // ---- Uydu testi (ham GNSS ölçümleri) ----

    private fun toggleGnssTest() {
        val probe = gnssProbe
        if (probe != null && probe.running) {
            probe.cancel()
            gnssProbe = null
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            toast("Uydu testi durduruldu")
            refresh()
            return
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                REQUEST_LOCATION
            )
            return
        }
        startGnssTest()
    }

    private fun startGnssTest() {
        saveFields()
        val probe = GnssProbe(
            this,
            GNSS_TEST_MS,
            onProgress = { line -> runOnUiThread { gnssText.text = line } },
            onDone = { json, verdict -> runOnUiThread { gnssFinished(json, verdict) } }
        )
        if (!probe.start()) {
            toast("Konum kapalı; açıp testi yeniden başlatın")
            try { startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) } catch (_: Exception) {}
            return
        }
        gnssProbe = probe
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        gnssButton.text = "Testi durdur"
        gnssText.text = "Başladı; uydular aranıyor…"
    }

    private fun gnssFinished(json: org.json.JSONObject, verdict: GnssProbeMath.Verdict) {
        gnssProbe = null
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val stamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("dd.MM HH:mm"))
        val body = "Son test: $stamp\n" + verdict.lines.joinToString("\n")
        val token = store.token
        val url = store.url
        if (token.isEmpty() || !url.startsWith("https://")) {
            store.gnssResult = "$body\nSiteye gönderilmedi: gönderim anahtarı/adresi eksik."
            refresh()
            return
        }
        store.gnssResult = "$body\nSiteye gönderiliyor…"
        refresh()
        Thread {
            val note = try {
                val (code, _) = Uploader.postForBody(GnssProbeMath.probeUrl(url), token, json.toString())
                when (code) {
                    in 200..299 -> "Sonuç siteye gönderildi."
                    401 -> "Siteye gönderilemedi: anahtar reddedildi (401)."
                    404 -> "Siteye gönderilemedi: sunucuda henüz yok (404)."
                    else -> "Siteye gönderilemedi (HTTP $code)."
                }
            } catch (e: Exception) {
                "Siteye gönderilemedi: ${e.message ?: "ağ hatası"}"
            }
            store.gnssResult = "$body\n$note"
        }.start()
    }

    // ---- Telegram ev botu ----

    /** Servis çalışıyorsa hemen bir ev botu yoklaması yaptırır. */
    private fun refreshService() {
        if (!store.running) return
        saveFields()
        try {
            startForegroundService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_REFRESH))
        } catch (e: Exception) {
            toast("Servis yenilenemedi: ${e.message}")
        }
        handler.postDelayed({ refresh() }, 1500)
    }

    // ---- Sesli bülten ----

    private fun pickBulletinTime() {
        TimePickerDialog(this, { _, hour, minute ->
            store.bulletinHour = hour
            store.bulletinMinute = minute
            store.bulletinEnabled = true
            Bulletin.schedule(this)
            toast("Bülten her gün ${Bulletin.clockLabel(hour, minute)} saatinde okunacak")
            refresh()
        }, store.bulletinHour, store.bulletinMinute, true).show()
    }

    private fun listenNow() {
        sendPlayer(BulletinService.ACTION_SPEAK)
    }

    private fun sendPlayer(action: String, configure: Intent.() -> Unit = {}) {
        val service = BulletinService.instance
        val active = service != null && service.state != BulletinService.State.IDLE
        // Çalan bülten yokken yalnızca dinleme komutları servisi başlatır.
        if (!active && action != BulletinService.ACTION_SPEAK && action != BulletinService.ACTION_TOGGLE) return
        try {
            BulletinService.send(this, action, configure)
            if (!active) toast("Bülten hazırlanıyor, birazdan çalacak")
        } catch (e: Exception) {
            toast("Bülten başlatılamadı: ${e.message}")
        }
        handler.postDelayed({ updatePlayer() }, 300)
    }

    private fun changeSpeed(direction: Int) {
        val service = BulletinService.instance
        if (service != null && (service.state == BulletinService.State.PLAYING || service.state == BulletinService.State.PAUSED)) {
            sendPlayer(if (direction > 0) BulletinService.ACTION_FASTER else BulletinService.ACTION_SLOWER)
        } else {
            store.bulletinSpeed = BulletinAudio.stepSpeed(store.bulletinSpeed, direction)
        }
        handler.postDelayed({ refresh() }, 200)
    }

    private fun updatePlayer() {
        if (!::playerText.isInitialized) return
        val service = BulletinService.instance
        val state = service?.state ?: BulletinService.State.IDLE
        val position = service?.positionMs() ?: 0
        val duration = service?.durationMs() ?: 0
        playerText.text = when (state) {
            BulletinService.State.IDLE -> "Hazır. Dinle'ye basınca güncel bülten çalınır."
            BulletinService.State.PREPARING -> "Bülten hazırlanıyor…"
            BulletinService.State.PLAYING -> "Çalıyor  ${BulletinAudio.timeLabel(position)} / ${BulletinAudio.timeLabel(duration)}"
            BulletinService.State.PAUSED -> "Duraklatıldı  ${BulletinAudio.timeLabel(position)} / ${BulletinAudio.timeLabel(duration)}"
            BulletinService.State.SPEAKING -> "Okunuyor (yedek yöntem; hız bir sonraki dinlemede uygulanır)"
        } + (service?.voiceLabel?.takeIf { it.isNotEmpty() && state != BulletinService.State.IDLE }?.let { "\n$it" } ?: "")
        playButton.text = when (state) {
            BulletinService.State.PLAYING -> "⏸ Duraklat"
            BulletinService.State.PAUSED -> "▶ Devam"
            BulletinService.State.PREPARING, BulletinService.State.SPEAKING -> "…"
            BulletinService.State.IDLE -> "▶ Dinle"
        }
        playerSeek.isEnabled = duration > 0
        if (!seeking) {
            playerSeek.max = duration.coerceAtLeast(1)
            playerSeek.progress = if (duration > 0) position else 0
        }
    }

    // ---- Ses seçimi ----

    /** Telefondaki bütün metin okuma motorlarının kurulu Türkçe seslerini toplar. */
    private fun loadVoices(done: (List<BulletinAudio.VoiceInfo>) -> Unit) {
        var probe: TextToSpeech? = null
        probe = TextToSpeech(applicationContext) { _ ->
            handler.post {
                val engines = try { probe?.engines.orEmpty().map { it.name to it.label } } catch (_: Exception) { emptyList() }
                probe?.shutdown()
                collectVoices(engines, 0, ArrayList(), done)
            }
        }
    }

    private fun collectVoices(
        engines: List<Pair<String, String>>, index: Int,
        acc: ArrayList<BulletinAudio.VoiceInfo>, done: (List<BulletinAudio.VoiceInfo>) -> Unit
    ) {
        if (index >= engines.size) { done(acc); return }
        val (engine, engineLabel) = engines[index]
        var finishedEngine = false
        var engineTts: TextToSpeech? = null
        val next = Runnable {
            if (finishedEngine) return@Runnable
            finishedEngine = true
            try { engineTts?.shutdown() } catch (_: Exception) {}
            collectVoices(engines, index + 1, acc, done)
        }
        engineTts = TextToSpeech(applicationContext, { status ->
            handler.post {
                if (finishedEngine) return@post
                if (status == TextToSpeech.SUCCESS) {
                    try {
                        acc += engineTts?.voices.orEmpty()
                            .map { BulletinService.toInfo(it, engine, engineLabel) }
                            .filter { it.language == "tr" && it.installed }
                    } catch (_: Exception) {}
                }
                next.run()
            }
        }, engine)
        // Yanıt vermeyen motor listeyi kilitlemesin.
        handler.postDelayed(next, 8000)
    }

    private fun pickVoice() {
        toast("Türkçe sesler aranıyor…")
        loadVoices { found ->
            if (isFinishing) return@loadVoices
            val voices = found.sortedWith(compareByDescending<BulletinAudio.VoiceInfo> { BulletinAudio.score(it, true) }.thenBy { it.name })
            val labels = ArrayList<String>()
            labels += "Otomatik (en doğal ses)"
            val perEngine = HashMap<String, Int>()
            val described = voices.map { v ->
                val n = perEngine.getOrDefault(v.engine, 0)
                perEngine[v.engine] = n + 1
                BulletinAudio.describe(v, n)
            }
            labels += described
            labels += "Daha fazla Türkçe ses indir…"
            AlertDialog.Builder(this)
                .setTitle(if (voices.isEmpty()) "Kurulu Türkçe ses bulunamadı" else "Bülten sesi")
                .setItems(labels.toTypedArray()) { _, which ->
                    when {
                        which == 0 -> { store.bulletinVoice = ""; store.bulletinVoiceLabel = ""; previewVoice() }
                        which == labels.lastIndex -> openTtsSettings()
                        else -> {
                            store.bulletinVoice = voices[which - 1].id
                            store.bulletinVoiceLabel = described[which - 1]
                            previewVoice()
                        }
                    }
                    refresh()
                }
                .setNegativeButton("Vazgeç", null)
                .show()
        }
    }

    /** Seçili sesle kısa bir örnek cümle okur (oynatıcının hızıyla). */
    private fun previewVoice() {
        previewTts?.shutdown()
        val chosen = store.bulletinVoice
        val engine = chosen.substringBefore('|', "").ifEmpty {
            try { packageManager.getPackageInfo(BulletinService.GOOGLE_TTS, 0); BulletinService.GOOGLE_TTS } catch (_: Exception) { "" }
        }
        var created: TextToSpeech? = null
        val listener = TextToSpeech.OnInitListener { status ->
            handler.post {
                val t = created ?: return@post
                if (status != TextToSpeech.SUCCESS) { toast("Ses motoru açılamadı"); return@post }
                val label = BulletinService.engineLabel(t, engine)
                val infos = try { t.voices.orEmpty().map { BulletinService.toInfo(it, engine, label) } } catch (_: Exception) { emptyList() }
                val pick = infos.firstOrNull { it.id == chosen } ?: BulletinAudio.best(infos, true)
                if (pick != null) t.voices?.firstOrNull { it.name == pick.name }?.let { t.voice = it } else t.language = BulletinService.TURKISH
                t.setSpeechRate(BulletinAudio.clampSpeed(store.bulletinSpeed))
                t.speak(
                    "Günaydın. Balkonda şu an dokuz derece. Öğleden sonra yağmur bekleniyor, çıkarken şemsiyeni yanına al.",
                    TextToSpeech.QUEUE_FLUSH, null, "preview"
                )
            }
        }
        created = if (engine.isNotEmpty()) TextToSpeech(applicationContext, listener, engine) else TextToSpeech(applicationContext, listener)
        previewTts = created
    }

    private fun openTtsSettings() {
        // Önce Türkçe ses verisini kurma ekranı; yoksa metin okuma ayarları.
        val attempts = listOf(
            Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).setPackage("com.google.android.tts"),
            Intent("com.android.settings.TTS_SETTINGS"),
            Intent(Settings.ACTION_SETTINGS)
        )
        for (attempt in attempts) {
            try {
                startActivity(attempt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                toast("Türkçe sesin indirili olduğundan emin olun")
                return
            } catch (_: Exception) {}
        }
        toast("Ayarlar açılamadı")
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_PERMISSIONS)
        }
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    // ---- İzinler ----

    private fun missingPermissions(): Array<String> {
        val wanted = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 31) {
            wanted += Manifest.permission.BLUETOOTH_SCAN
            wanted += Manifest.permission.BLUETOOTH_CONNECT
        } else {
            wanted += Manifest.permission.ACCESS_FINE_LOCATION
        }
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        return wanted.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }.toTypedArray()
    }

    private fun requestPermissionsIfNeeded(): Boolean {
        val missing = missingPermissions()
        if (missing.isEmpty()) {
            toast("Gerekli izinler zaten verilmiş")
            return true
        }
        requestPermissions(missing, REQUEST_PERMISSIONS)
        return false
    }

    @Deprecated("Deprecated in Java")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_LOCATION) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) startGnssTest()
            else toast("Hassas konum izni verilmedi; uydu testi yapılamaz")
            return
        }
        if (requestCode != REQUEST_PERMISSIONS) return
        // Bildirim izni isteğe bağlıdır; Bluetooth izinleri zorunludur.
        val bluetoothDenied = permissions.indices.any {
            grantResults.getOrNull(it) != PackageManager.PERMISSION_GRANTED &&
                permissions[it] != Manifest.permission.POST_NOTIFICATIONS
        }
        toast(if (bluetoothDenied) "Bluetooth izni verilmedi; sensörü okuyamam" else "İzinler verildi")
    }

    private fun bluetoothPermissionsGranted(): Boolean =
        missingPermissions().none { it != Manifest.permission.POST_NOTIFICATIONS }

    private fun requestBatteryExemption() {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (power.isIgnoringBatteryOptimizations(packageName)) {
            toast("Pil kısıtlaması zaten kapalı")
            return
        }
        try {
            startActivity(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
            )
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    // ---- Sensör arama ----

    private fun startScan() {
        if (!bluetoothPermissionsGranted()) {
            requestPermissionsIfNeeded()
            return
        }
        val adapter: BluetoothAdapter? = (getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
        if (adapter == null || !adapter.isEnabled) {
            toast("Bluetooth kapalı; açıp tekrar deneyin")
            return
        }
        val scanner = adapter.bluetoothLeScanner
        if (scanner == null || scanning) return
        scanning = true
        val found = LinkedHashMap<String, ScanResult>()
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                found[result.device.address] = result
            }
        }
        statusText.text = "Sensör aranıyor (8 saniye)…"
        scanner.startScan(callback)
        handler.postDelayed({
            try { scanner.stopScan(callback) } catch (_: Exception) {}
            scanning = false
            showScanResults(found.values.toList())
            refresh()
        }, 8000)
    }

    private fun showScanResults(results: List<ScanResult>) {
        fun nameOf(r: ScanResult) = r.scanRecord?.deviceName ?: r.device.name ?: ""
        val named = results.filter { nameOf(it).isNotEmpty() }
        val likely = named.filter {
            val n = nameOf(it)
            n.contains("LYWSD03MMC", ignoreCase = true) || n.startsWith("ATC_") || n.startsWith("MJ_")
        }
        val list = (if (likely.isNotEmpty()) likely else named).sortedByDescending { it.rssi }
        if (list.isEmpty()) {
            toast("Sensör bulunamadı. Termometreyi telefona yaklaştırıp tekrar deneyin.")
            return
        }
        val items = list.map { "${nameOf(it)} · ${it.device.address} · ${it.rssi} dBm" }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(if (likely.isNotEmpty()) "Sensörü seçin" else "Sensör adıyla eşleşen yok; listeden seçin")
            .setItems(items) { _, which ->
                store.address = list[which].device.address
                store.deviceName = nameOf(list[which])
                refresh()
            }
            .setNegativeButton("Vazgeç", null)
            .show()
    }

    // ---- Başlat / durdur ----

    private fun toggleRunning() {
        saveFields()
        if (store.running) {
            startService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_STOP))
            store.status = "Durduruldu"
            refresh()
            return
        }
        if (!readyToRun()) return
        startForegroundService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_READ))
        store.running = true
        store.status = "Başlatıldı; ilk ölçüm alınıyor…"
        refresh()
    }

    private fun runNow() {
        saveFields()
        if (!readyToRun()) return
        store.status = "Ölçüm alınıyor…"
        startForegroundService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_READ))
    }

    private fun readyToRun(): Boolean {
        if (!store.url.startsWith("https://")) {
            toast("Gönderim adresi https:// ile başlamalı")
            return false
        }
        if (store.token.isEmpty()) {
            toast("Önce gönderim anahtarını girin")
            return false
        }
        if (store.address.isEmpty()) {
            if (!barometer.available) {
                toast("Önce termometreyi seçin; bu telefonda barometre yok")
                return false
            }
            // Yalnızca basınç: Bluetooth izni gerekmez; bildirim izni varsa iyi olur.
            if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_PERMISSIONS)
            }
            return true
        }
        if (!bluetoothPermissionsGranted()) {
            requestPermissionsIfNeeded()
            return false
        }
        return true
    }

    companion object {
        const val ACTION_LISTEN = "com.muhsin.icsensor.BULLETIN_LISTEN"
        private const val REQUEST_PERMISSIONS = 42
        private const val REQUEST_LOCATION = 43
        private const val GNSS_TEST_MS = 5 * 60 * 1000L
    }
}
