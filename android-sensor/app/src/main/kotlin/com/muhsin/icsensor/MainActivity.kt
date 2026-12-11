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
import android.graphics.BitmapFactory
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
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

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
    private lateinit var botSwitch: Switch
    private lateinit var cameraButton: Button
    private lateinit var rotationButton: Button
    private lateinit var botText: TextView
    private lateinit var photoPreview: ImageView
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
        // Güncelleme ya da yeniden başlatma sonrası servis kamerasız başlamış olabilir; uygulama önündeyken düzeltilir.
        if (store.running && store.homeBotEnabled && !SensorService.cameraForeground &&
            checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            refreshService()
        }
    }

    override fun onPause() {
        store.prefs.unregisterOnSharedPreferenceChangeListener(prefsListener)
        saveFields()
        super.onPause()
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

    private fun buildUi(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(24), dp(18), dp(24))
        }
        column.addView(label("Sensör Köprüsü", bold = true, size = 22f))
        column.addView(label("Yaklaşık 30 dakikada bir Xiaomi LYWSD03MMC termometresini (seçildiyse) Bluetooth ile, telefonun kendi barometresini (varsa) de doğrudan okur ve siteye gönderir. Basınç, sitedeki Balkon istasyonunda görünür. Telefon şarjda ve internete bağlı kalmalı. Ayrıca her sabah hava bültenini sesli okuyabilir ve Telegram ev botuna evin durumunu ve fotoğrafı verir (aşağıda)."))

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
        column.addView(button("Şimdi dinle") { listenNow() })
        column.addView(button("Türkçe sesi kontrol et") { openTtsSettings() })
        bulletinText = TextView(this).apply { textSize = 15f }
        column.addView(bulletinText)

        column.addView(label("Telegram ev botu", bold = true, size = 18f))
        column.addView(label("Dışarıdayken Telegram'dan \"ev\" yazınca iç ve dış sıcaklık, nem ve elektrik durumu gelir; \"foto\" yazınca bu telefon bir fotoğraf çekip gönderir. Uygulama bunun için yaklaşık 30 saniyede bir sunucuya şarj durumunu bildirir. Fotoğraf yalnızca istenince çekilir, telefonda saklanmaz."))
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
        column.addView(button("Kamera iznini ver") { requestCameraPermission() })
        cameraButton = button("Kamera") {
            store.photoFront = !store.photoFront
            refresh()
        }
        column.addView(cameraButton)
        rotationButton = button("Yön") {
            store.photoRotation = HomeBotMath.nextRotation(store.photoRotation)
            refresh()
        }
        column.addView(rotationButton)
        column.addView(button("Deneme fotoğrafı çek") { testPhoto() })
        botText = TextView(this).apply { textSize = 15f }
        column.addView(botText)
        photoPreview = ImageView(this).apply {
            adjustViewBounds = true
            visibility = View.GONE
            setPadding(0, dp(8), 0, 0)
        }
        column.addView(photoPreview)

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
        botSwitch.isChecked = store.homeBotEnabled
        cameraButton.text = "Kamera: " + (if (store.photoFront) "ön" else "arka") + " (değiştir)"
        rotationButton.text = "Fotoğraf yönü: ${store.photoRotation}° (döndür)"
        val botLines = ArrayList<String>()
        botLines += if (!store.homeBotEnabled) "Kapalı" else if (!store.running) "Köprü durdurulmuş; çalışması için Başlat'a basın." else "Açık"
        botLines += if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            if (store.running && !SensorService.cameraForeground) "Kamera izni var; arka planda çekim için bir kez Durdur ve Başlat'a basın."
            else "Kamera izni var"
        } else "Kamera izni yok (fotoğraf çekilemez)"
        if (store.botStatus.isNotEmpty()) botLines += "Son yoklama: ${store.botStatus}"
        if (store.photoStatus.isNotEmpty()) botLines += "Son fotoğraf: ${store.photoStatus}"
        botText.text = botLines.joinToString("\n")
    }

    // ---- Telegram ev botu ----

    private fun requestCameraPermission() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            toast("Kamera izni zaten verilmiş")
            refreshService()
            return
        }
        requestPermissions(arrayOf(Manifest.permission.CAMERA), REQUEST_CAMERA)
    }

    /** Servis çalışıyorsa ön plan türünü (kamera) yeniler ve hemen yoklar. Uygulama önündeyken çağrılır. */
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

    private fun testPhoto() {
        val taker = PhotoTaker(this)
        if (!taker.hasPermission()) {
            requestCameraPermission()
            return
        }
        botText.text = "Deneme fotoğrafı çekiliyor…"
        val front = store.photoFront
        val rotation = store.photoRotation
        Thread {
            try {
                val jpeg = taker.capture(front, rotation)
                val options = BitmapFactory.Options().apply { inSampleSize = 4 }
                val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options)
                runOnUiThread {
                    refresh()
                    photoPreview.setImageBitmap(bitmap)
                    photoPreview.visibility = View.VISIBLE
                    toast("Telegram'a giden fotoğraf böyle görünecek (yön yanlışsa \"döndür\")")
                }
            } catch (e: Exception) {
                runOnUiThread {
                    refresh()
                    toast("Fotoğraf çekilemedi: ${e.message}")
                }
            }
        }.start()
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
        try {
            startForegroundService(Intent(this, BulletinService::class.java).setAction(BulletinService.ACTION_SPEAK))
            toast("Bülten alınıyor, birazdan okunacak")
        } catch (e: Exception) {
            toast("Bülten başlatılamadı: ${e.message}")
        }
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
        if (requestCode == REQUEST_CAMERA) {
            val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
            toast(if (granted) "Kamera izni verildi" else "Kamera izni verilmedi; fotoğraf çekilemez")
            if (granted) refreshService()
            refresh()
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
        private const val REQUEST_CAMERA = 43
    }
}
