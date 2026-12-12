package com.muhsin.icsensor

import org.json.JSONObject

/** Evin yerel yapay zekâsı için saf yardımcılar (Android'e bağımlı değil; birim testli). */
object HomeAiMath {
    // Qwen3 4B Instruct 2507 (Apache 2.0), 4 bit (Q4_0). Sabit sürüm: dosya değişirse boyut ve özet tutmaz.
    const val MODEL_NAME = "Qwen3 4B"
    const val MODEL_FILE = "Qwen3-4B-Instruct-2507-Q4_0.gguf"
    const val MODEL_URL = "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/" +
        "a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_0.gguf"
    const val MODEL_BYTES = 2_375_773_280L
    const val MODEL_SHA256 = "e0ba675d86ab277c61701c6793659b2ae801d95e3be791464c321e6fbf613be2"

    const val N_CTX = 3072
    const val N_THREADS = 4
    const val CONTEXT_PLACEHOLDER = "{{context}}"
    val CONTEXT_URLS = listOf(
        "https://istanbulunhavasi.com/api/ai/context",
        "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/api/ai/context"
    )
    const val NO_CONTEXT = "Hava ve ev verisi şu an alınamadı."
    /** Sunucudaki soru isteminin kopyası; sunucu yenisini gönderince o kullanılır (Store.aiAskSystem). */
    const val ASK_SYSTEM_DEFAULT =
        "Sen Muhsin'in evindeki telefonda çalışan yardımcı yapay zekâsın. Telegram'dan gelen sorulara kısa, samimi ve doğal Türkçeyle cevap ver. " +
        "Hava, ev ve sıcaklık sorularında yalnızca aşağıdaki verilere dayan: verideki saatleri ve sayıları aynen kullan, veride olmayan bir sayı ya da bilgi uydurma; " +
        "veride yoksa bilmediğini açıkça söyle. Genel sorularda kısa ve dikkatli cevap ver, emin değilsen söyle. " +
        "En fazla 3 kısa cümle yaz; liste, başlık ve emoji kullanma.\n\nVeriler:\n" + CONTEXT_PLACEHOLDER

    fun nextUrl(indoorUrl: String): String = HomeBotMath.baseUrl(indoorUrl) + "/api/home-ai/next"
    fun resultUrl(indoorUrl: String): String = HomeBotMath.baseUrl(indoorUrl) + "/api/home-ai/result"

    data class Message(val role: String, val content: String)

    data class Job(
        val id: Long,
        val kind: String,
        val system: String,
        val needsContext: Boolean,
        val messages: List<Message>,
        val maxTokens: Int,
        val temperature: Float
    )

    /** Sunucunun /api/home-ai/next cevabındaki işi okur; geçersizse null. */
    fun parseJob(json: JSONObject?): Job? {
        if (json == null) return null
        val id = json.optLong("id", -1L)
        val system = json.optString("system", "")
        val arr = json.optJSONArray("messages") ?: return null
        if (id <= 0 || system.isEmpty() || arr.length() == 0) return null
        val messages = ArrayList<Message>()
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            val role = m.optString("role")
            val content = m.optString("content")
            if ((role == "user" || role == "assistant") && content.isNotEmpty()) messages += Message(role, content)
        }
        if (messages.isEmpty() || messages.last().role != "user") return null
        val contextUrl = if (json.isNull("context_url")) "" else json.optString("context_url", "")
        return Job(
            id = id,
            kind = json.optString("kind", "ask"),
            system = system,
            needsContext = contextUrl.isNotEmpty() || system.contains(CONTEXT_PLACEHOLDER),
            messages = messages,
            maxTokens = json.optInt("max_tokens", 200).coerceIn(16, 400),
            temperature = json.optDouble("temperature", 0.5).toFloat().coerceIn(0.05f, 1.2f)
        )
    }

    fun fillContext(system: String, context: String?): String =
        system.replace(CONTEXT_PLACEHOLDER, context?.trim()?.ifEmpty { null } ?: NO_CONTEXT)

    private fun clean(text: String): String = text.replace("<|im_start|>", "").replace("<|im_end|>", "")

    /** Qwen'in ChatML biçimi. Sistem kısmı her zaman aynı başlar: telefon onu önceden işleyip saklar. */
    fun systemPrefix(system: String): String = "<|im_start|>system\n${clean(system)}<|im_end|>\n"

    fun chatml(system: String, messages: List<Message>): String {
        val sb = StringBuilder(systemPrefix(system))
        for (m in messages) sb.append("<|im_start|>").append(m.role).append('\n').append(clean(m.content)).append("<|im_end|>\n")
        return sb.append("<|im_start|>assistant\n").toString()
    }

    /** Model cevabını temizler: düşünme bloğu, biçim işaretleri ve fazla boşluk. */
    fun cleanAnswer(text: String): String = text
        .replace(Regex("<think>[\\s\\S]*?</think>"), "")
        .replace("<think>", "").replace("</think>", "")
        .replace(Regex("\\*\\*|__|^#+\\s*", RegexOption.MULTILINE), "")
        .replace(Regex("[ \\t]+\n"), "\n")
        .replace(Regex("\n{3,}"), "\n\n")
        .trim()

    // ---- Sabah bülteni ----

    const val BULLETIN_SYSTEM =
        "Sen sabah hava bültenini sesli okuyan samimi bir radyo sunucususun. Sana verilen bülten metnini daha doğal ve akıcı " +
        "bir konuşma diline çevir. Kurallar: bütün bilgileri koru, bilgi ekleme ya da çıkarma. Sayıları, saatleri ve birimleri " +
        "aynen ve rakamla yaz; metinde olmayan hiçbir sayı yazma. Emoji, başlık ve liste kullanma. Yalnızca okunacak metni yaz."

    fun bulletinPrompt(template: String): String = chatml(BULLETIN_SYSTEM, listOf(Message("user", template)))

    private val NUMBER = Regex("\\d+(?:[.,]\\d+)?")

    /** Metindeki sayılar ("06" → "6", "2.5" → "2,5"). */
    fun numbersIn(text: String): Set<String> = NUMBER.findAll(text).map { m ->
        val v = m.value.replace('.', ',')
        val whole = v.substringBefore(',').trimStart('0').ifEmpty { "0" }
        val frac = if (v.contains(',')) v.substringAfter(',').trimEnd('0') else ""
        if (frac.isEmpty()) whole else "$whole,$frac"
    }.toSet()

    /** Konuşmaya uygun olmayan karakterleri (emoji vb.) atar. */
    fun stripForSpeech(text: String): String {
        val sb = StringBuilder()
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            val type = Character.getType(cp)
            val keep = cp < 0x2000 || Character.isLetterOrDigit(cp) || cp in 0x2010..0x2027 ||
                (type != Character.OTHER_SYMBOL.toInt() && type != Character.SURROGATE.toInt() && cp !in 0xFE00..0xFE0F && cp != 0x200D)
            if (keep) sb.appendCodePoint(cp)
            i += Character.charCount(cp)
        }
        return sb.toString().replace(Regex("[ \\t]{2,}"), " ").trim()
    }

    /**
     * Yapay zekânın yazdığı bülteni denetler: yeni sayı uydurmamış, aşırı kısaltmamış ya da uzatmamış olmalı.
     * Dönüş: sorun yoksa null, varsa kısa neden.
     */
    fun bulletinProblem(template: String, rewritten: String): String? {
        val out = rewritten.trim()
        if (out.length < 40) return "çok kısa"
        val ratio = out.length.toDouble() / template.trim().length.coerceAtLeast(1)
        if (ratio < 0.55) return "bilgi eksik olabilir"
        if (ratio > 1.8) return "çok uzun"
        val known = numbersIn(template)
        val invented = numbersIn(out) - known
        if (invented.isNotEmpty()) return "metinde olmayan sayı: ${invented.take(3).joinToString(", ")}"
        // Önemli sayıların çoğu korunmalı (yağış, sıcaklık, saat).
        val kept = numbersIn(out).size.toDouble() / known.size.coerceAtLeast(1)
        if (known.size >= 4 && kept < 0.6) return "sayıların bir kısmı düşmüş"
        return null
    }

    /** "12,3 sn · 7,1 belirteç/sn" gibi kısa hız etiketi. */
    fun speedLabel(seconds: Double, newTokens: Int, genMs: Long): String {
        val tps = if (genMs > 0) newTokens * 1000.0 / genMs else 0.0
        return String.format(java.util.Locale.ROOT, "%.0f sn · %.1f kelime parçası/sn", seconds, tps).replace('.', ',')
    }
}
