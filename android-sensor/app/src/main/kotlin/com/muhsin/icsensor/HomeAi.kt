package com.muhsin.icsensor

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.PowerManager
import android.os.StatFs
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Evin yerel yapay zekâsı: telefonda internetsiz çalışan küçük dil modeli (Qwen3 4B, llama.cpp).
 *
 * - Model bir kez Wi-Fi ile indirilir (2,4 GB), özeti denetlenir, uygulamanın kendi klasöründe durur.
 * - Açıkken ayrı bir iş parçacığı sunucuyu uzun yoklamayla dinler (/api/home-ai/next): Telegram'daki soru
 *   gelince sitenin güncel hava metnini alır, cevabı üretir, /api/home-ai/result ile gönderir.
 * - Boş vakitte soru isteminin başını önceden işler; böylece cevap birkaç saniyede başlar.
 * - Sabah bülteninden birkaç dakika önce bülten metnini daha doğal bir dille yeniden yazar; sayılar
 *   denetimden geçmezse bülten eskisi gibi şablon metniyle okunur.
 */
object HomeAi {
    private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    private const val LONG_POLL_SEC = 25
    private const val WARM_EVERY_MS = 10 * 60 * 1000L
    private const val BULLETIN_LEAD_MS = 8 * 60 * 1000L
    const val AI_BULLETIN_FRESH_MS = 45 * 60 * 1000L

    @Volatile private var worker: Thread? = null
    @Volatile private var verifying = false
    @Volatile var busy: String = ""
        private set
    private val genLock = Any()

    fun modelDir(context: Context): File = File(context.getExternalFilesDir(null) ?: context.filesDir, "models")
    fun modelFile(context: Context): File = File(modelDir(context), HomeAiMath.MODEL_FILE)
    private fun partFile(context: Context): File = File(modelDir(context), HomeAiMath.MODEL_FILE + ".part")

    fun modelReady(context: Context): Boolean {
        val f = modelFile(context)
        return f.exists() && f.length() == HomeAiMath.MODEL_BYTES && Store(context).aiModelVerified
    }

    private fun now(): String = LocalTime.now().format(CLOCK)

    // ---- İndirme ----

    /** İndirmeyi başlatır; sorun varsa Türkçe neden döner. */
    fun startDownload(context: Context): String? {
        val store = Store(context)
        if (modelReady(context)) return "Model zaten indirilmiş."
        val dir = modelDir(context)
        dir.mkdirs()
        val free = try { StatFs(dir.path).availableBytes } catch (_: Exception) { Long.MAX_VALUE }
        if (free < HomeAiMath.MODEL_BYTES + 300_000_000L) {
            return "Telefonda yeterli boş yer yok: ${gb(HomeAiMath.MODEL_BYTES + 300_000_000L)} gerekli, ${gb(free)} boş."
        }
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        if (store.aiDownloadId > 0) try { dm.remove(store.aiDownloadId) } catch (_: Exception) {}
        partFile(context).delete()
        val req = DownloadManager.Request(Uri.parse(HomeAiMath.MODEL_URL))
            .setTitle("Yerel yapay zekâ modeli")
            .setDescription("${HomeAiMath.MODEL_NAME} · ${gb(HomeAiMath.MODEL_BYTES)}")
            .setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI)
            .setAllowedOverMetered(false)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setDestinationInExternalFilesDir(context, null, "models/" + HomeAiMath.MODEL_FILE + ".part")
        store.aiDownloadId = dm.enqueue(req)
        store.aiModelVerified = false
        store.aiStatus = "${now()} · model indiriliyor (yalnızca Wi-Fi)"
        return null
    }

    fun gb(bytes: Long): String = String.format(java.util.Locale.ROOT, "%.1f GB", bytes / 1e9).replace('.', ',')

    /**
     * İndirmenin durumu (ekran için). İndirme bittiyse özeti arka planda denetler ve dosyayı yerine koyar.
     */
    fun downloadState(context: Context): String {
        val store = Store(context)
        if (modelReady(context)) return "İndirildi (${gb(HomeAiMath.MODEL_BYTES)})"
        if (verifying) return "İndirildi, dosya denetleniyor…"
        val id = store.aiDownloadId
        if (id <= 0) return "İndirilmedi"
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        val c = try { dm.query(DownloadManager.Query().setFilterById(id)) } catch (_: Exception) { null } ?: return "İndirilmedi"
        c.use {
            if (!it.moveToFirst()) return "İndirme bulunamadı; yeniden başlatın"
            val status = it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
            val done = it.getLong(it.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
            val reason = it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
            val pct = (done * 100 / HomeAiMath.MODEL_BYTES).coerceIn(0, 100)
            return when (status) {
                DownloadManager.STATUS_SUCCESSFUL -> { verifyAsync(context); "İndirildi, dosya denetleniyor…" }
                DownloadManager.STATUS_RUNNING -> "İndiriliyor: %$pct (${gb(done)} / ${gb(HomeAiMath.MODEL_BYTES)})"
                DownloadManager.STATUS_PENDING -> "İndirme sırada bekliyor"
                DownloadManager.STATUS_PAUSED -> "Duraklatıldı: %$pct" + when (reason) {
                    DownloadManager.PAUSED_QUEUED_FOR_WIFI, DownloadManager.PAUSED_WAITING_FOR_NETWORK -> " (Wi-Fi bekleniyor)"
                    DownloadManager.PAUSED_WAITING_TO_RETRY -> " (yeniden denenecek)"
                    else -> ""
                }
                DownloadManager.STATUS_FAILED -> "İndirme başarısız (kod $reason); yeniden başlatın"
                else -> "İndirme durumu bilinmiyor"
            }
        }
    }

    private fun verifyAsync(context: Context) {
        if (verifying) return
        verifying = true
        val app = context.applicationContext
        Thread {
            val store = Store(app)
            try {
                val part = partFile(app)
                val target = modelFile(app)
                val src = if (part.exists()) part else target
                if (src.length() != HomeAiMath.MODEL_BYTES) {
                    store.aiStatus = "${now()} · indirilen dosyanın boyutu tutmuyor; yeniden indirin"
                    src.delete()
                    store.aiDownloadId = 0
                    return@Thread
                }
                val md = MessageDigest.getInstance("SHA-256")
                src.inputStream().use { input ->
                    val buf = ByteArray(1 shl 20)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        md.update(buf, 0, n)
                    }
                }
                val hex = md.digest().joinToString("") { "%02x".format(it) }
                if (hex != HomeAiMath.MODEL_SHA256) {
                    store.aiStatus = "${now()} · indirilen dosya bozuk; yeniden indirin"
                    src.delete()
                    store.aiDownloadId = 0
                    return@Thread
                }
                if (src != target) {
                    target.delete()
                    if (!src.renameTo(target)) throw IOException("dosya yerine konamadı")
                }
                store.aiModelVerified = true
                store.aiDownloadId = 0
                store.aiStatus = "${now()} · model hazır; yapay zekâyı açabilirsiniz"
                if (store.aiEnabled) ensureWorker(app)
            } catch (e: Exception) {
                store.aiStatus = "${now()} · dosya denetlenemedi (${e.message})"
            } finally {
                verifying = false
            }
        }.apply { name = "home-ai-verify"; isDaemon = true }.start()
    }

    fun deleteModel(context: Context) {
        stop()
        LocalLlm.free()
        val store = Store(context)
        store.aiModelVerified = false
        store.aiDownloadId = 0
        modelFile(context).delete()
        partFile(context).delete()
        store.aiStatus = "${now()} · model silindi"
    }

    // ---- Üretim ----

    /** Modeli gerekiyorsa yükler; hata varsa Türkçe neden. */
    fun ensureLoaded(context: Context): String? {
        if (!modelReady(context)) return "model indirilmedi"
        if (!LocalLlm.available) return "yerel model kitaplığı bu telefonda çalışmıyor"
        val path = modelFile(context).absolutePath
        if (LocalLlm.loadedPath == path) return null
        busy = "model belleğe yükleniyor"
        return try { LocalLlm.load(path) } finally { busy = "" }
    }

    fun generate(prompt: String, maxTokens: Int, temperature: Float, timeoutMs: Int, what: String): LocalLlm.Result =
        synchronized(genLock) {
            busy = what
            try { LocalLlm.generate(prompt, maxTokens, temperature, timeoutMs) } finally { busy = "" }
        }

    fun fetchContext(): String? = try { Bulletin.fetchText(HomeAiMath.CONTEXT_URLS) } catch (_: Exception) { null }

    /** Ekrandaki "Dene" düğmesi: bir soruyu doğrudan yerel modele sorar (Telegram'a bir şey gitmez). */
    fun tryQuestion(context: Context, system: String, question: String): String {
        ensureLoaded(context)?.let { return "Model hazır değil: $it" }
        val prompt = HomeAiMath.chatml(HomeAiMath.fillContext(system, fetchContext()),
            listOf(HomeAiMath.Message("user", question)))
        val r = generate(prompt, 200, 0.4f, 180_000, "deneme sorusu")
        if (!r.ok) return "Cevap üretilemedi: ${r.error}"
        return HomeAiMath.cleanAnswer(r.text) + "\n\n(" + HomeAiMath.speedLabel(r.seconds, r.newTokens, r.genMs) + ")"
    }

    // ---- Sabah bülteni ----

    /** Şablon bülteni yapay zekâyla yeniden yazar; denetimden geçmezse null ve neden. */
    fun rewriteBulletin(context: Context, template: String): Pair<String?, String> {
        ensureLoaded(context)?.let { return null to it }
        val r = generate(HomeAiMath.bulletinPrompt(template), 380, 0.5f, 240_000, "sabah bülteni yazılıyor")
        if (!r.ok) return null to r.error
        if (r.stopped != "eog") return null to "metin yarım kaldı"
        val text = HomeAiMath.stripForSpeech(HomeAiMath.cleanAnswer(r.text))
        HomeAiMath.bulletinProblem(template, text)?.let { return null to it }
        return text to HomeAiMath.speedLabel(r.seconds, r.newTokens, r.genMs)
    }

    /** Bülten servisi için: taze bir yapay zekâ metni varsa onu, yoksa şablonu döndürür. */
    fun bulletinTextFor(context: Context, template: String): String {
        val store = Store(context)
        val ai = store.aiBulletinText
        val fresh = System.currentTimeMillis() - store.aiBulletinAt in 0..AI_BULLETIN_FRESH_MS
        return if (store.aiBulletin && ai.isNotEmpty() && fresh) ai else template
    }

    private fun maybePrepareBulletin(context: Context, store: Store) {
        if (!store.aiBulletin || !store.bulletinEnabled) return
        val next = store.bulletinNext
        val left = next - System.currentTimeMillis()
        if (next <= 0 || left !in 0..BULLETIN_LEAD_MS || store.aiBulletinFor == next) return
        store.aiBulletinFor = next
        val template = try { Bulletin.fetchText() } catch (e: Exception) {
            store.aiBulletinStatus = "${now()} · bülten alınamadı; şablon okunacak"
            return
        }
        val (text, note) = rewriteBulletin(context, template)
        if (text != null) {
            store.aiBulletinText = text
            store.aiBulletinAt = System.currentTimeMillis()
            store.aiBulletinStatus = "${now()} · yapay zekâ yazdı ($note)"
        } else {
            store.aiBulletinStatus = "${now()} · şablon okunacak ($note)"
        }
    }

    // ---- Telegram soru kuyruğu ----

    fun ensureWorker(context: Context) {
        val app = context.applicationContext
        val store = Store(app)
        if (!store.running || !store.aiEnabled || !modelReady(app)) return
        synchronized(this) {
            if (worker?.isAlive == true) return
            worker = Thread { runWorker(app) }.apply { name = "home-ai"; isDaemon = true; start() }
        }
    }

    fun stop() {
        worker?.interrupt()
        worker = null
        LocalLlm.cancel()
    }

    private fun runWorker(context: Context) {
        val store = Store(context)
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "icsensor:homeai")
        var warmSystem = store.aiAskSystem
        var lastWarm = 0L
        var failures = 0
        try {
            while (!Thread.currentThread().isInterrupted && store.running && store.aiEnabled) {
                wakeLock.acquire(10 * 60 * 1000L)
                try {
                    val token = store.token
                    if (token.isEmpty() || !store.url.startsWith("https://")) {
                        store.aiStatus = "${now()} · gönderim anahtarı/adresi eksik"
                        Thread.sleep(60_000)
                        continue
                    }
                    val loadError = ensureLoaded(context)
                    if (loadError != null) {
                        store.aiStatus = "${now()} · $loadError"
                        poll(store, ready = false, state = loadError, wait = 0)
                        Thread.sleep(120_000)
                        continue
                    }
                    maybePrepareBulletin(context, store)
                    if (warmSystem.isNotEmpty() && System.currentTimeMillis() - lastWarm > WARM_EVERY_MS) {
                        lastWarm = System.currentTimeMillis()
                        val sys = HomeAiMath.fillContext(warmSystem, fetchContext())
                        generate(HomeAiMath.systemPrefix(sys), 0, 0.4f, 120_000, "hazırlanıyor")
                    }
                    val reply = poll(store, ready = true, state = "hazır", wait = LONG_POLL_SEC)
                    failures = 0
                    reply.optJSONObject("warm")?.optString("system")?.let {
                        if (it.isNotEmpty() && it != warmSystem) { warmSystem = it; store.aiAskSystem = it }
                    }
                    val job = HomeAiMath.parseJob(reply.optJSONObject("job"))
                    if (job != null) handleJob(store, job) else store.aiStatus = "${now()} · hazır, soru bekleniyor"
                } catch (e: InterruptedException) {
                    break
                } catch (e: Exception) {
                    failures++
                    store.aiStatus = "${now()} · bağlanılamadı (${e.message ?: "ağ hatası"})"
                    try { Thread.sleep((15_000L * failures).coerceAtMost(120_000L)) } catch (_: InterruptedException) { break }
                } finally {
                    if (wakeLock.isHeld) wakeLock.release()
                }
            }
        } finally {
            if (!store.aiEnabled) store.aiStatus = "${now()} · kapalı"
            synchronized(this) { if (worker == Thread.currentThread()) worker = null }
        }
    }

    private fun poll(store: Store, ready: Boolean, state: String, wait: Int): JSONObject {
        val body = JSONObject().apply {
            put("ready", ready)
            put("model", HomeAiMath.MODEL_NAME)
            put("state", state)
            put("wait", wait)
            put("app_version", BuildInfo.VERSION)
        }
        val (code, text) = postLong(HomeAiMath.nextUrl(store.url), store.token, body.toString(), (wait + 20) * 1000)
        if (code !in 200..299) throw IOException(HomeBotMath.pollStatus(code))
        return try { JSONObject(text) } catch (_: Exception) { JSONObject() }
    }

    private fun handleJob(store: Store, job: HomeAiMath.Job) {
        val what = if (job.kind == "spanish") "İspanyolca cevap yazılıyor" else "soru cevaplanıyor"
        store.aiStatus = "${now()} · $what"
        val system = if (job.needsContext) HomeAiMath.fillContext(job.system, fetchContext()) else job.system
        val r = generate(HomeAiMath.chatml(system, job.messages), job.maxTokens, job.temperature, 150_000, what)
        val answer = if (r.ok) HomeAiMath.cleanAnswer(r.text) else ""
        val body = JSONObject().put("id", job.id).put("stats", r.statsJson())
        if (answer.isNotEmpty()) body.put("text", answer) else body.put("error", r.error.ifEmpty { "boş cevap" })
        // Cevap kaybolmasın: gönderim bir kez daha denenir.
        var sent = false
        for (attempt in 0..2) {
            try {
                val (code, _) = postLong(HomeAiMath.resultUrl(store.url), store.token, body.toString(), 30_000)
                if (code in 200..299) { sent = true; break }
            } catch (_: IOException) {}
            Thread.sleep(3000)
        }
        store.aiLast = "${now()} · " + (if (answer.isNotEmpty()) "cevaplandı, " + HomeAiMath.speedLabel(r.seconds, r.newTokens, r.genMs)
            else "cevap üretilemedi (${r.error})") + if (sent) "" else " · gönderilemedi"
        store.aiStatus = "${now()} · hazır, soru bekleniyor"
    }

    private fun postLong(url: String, token: String, json: String, readTimeoutMs: Int): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15000
            conn.readTimeout = readTimeoutMs
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.outputStream.use { it.write(json.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val body = try {
                (if (code in 200..299) conn.inputStream else conn.errorStream)?.use { String(it.readBytes(), Charsets.UTF_8) } ?: ""
            } catch (_: IOException) { "" }
            return code to body
        } finally {
            conn.disconnect()
        }
    }
}
