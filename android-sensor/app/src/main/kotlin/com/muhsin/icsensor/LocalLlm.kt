package com.muhsin.icsensor

import org.json.JSONObject

/** llama.cpp tabanlı yerel dil modeli (libLocalllm.so, engine.cpp). Bütün çağrılar arka planda yapılmalı. */
object LocalLlm {
    data class Result(
        val ok: Boolean,
        val text: String,
        val error: String,
        val promptTokens: Int,
        val reusedTokens: Int,
        val newTokens: Int,
        val prefillMs: Long,
        val genMs: Long,
        val stopped: String
    ) {
        val seconds: Double get() = (prefillMs + genMs) / 1000.0
        fun statsJson(): JSONObject = JSONObject().apply {
            put("seconds", seconds)
            put("prompt_tokens", promptTokens)
            put("reused_tokens", reusedTokens)
            put("new_tokens", newTokens)
            put("prefill_ms", prefillMs)
            put("gen_ms", genMs)
            put("stopped", stopped)
        }
    }

    private val libraryError: String? = try {
        System.loadLibrary("localllm")
        null
    } catch (e: Throwable) {
        "yerel model kitaplığı yüklenemedi (${e.message})"
    }

    @Volatile var loadedPath: String? = null
        private set

    val available: Boolean get() = libraryError == null

    private external fun nativeLoad(path: ByteArray, nCtx: Int, nThreads: Int): ByteArray
    private external fun nativeFree()
    private external fun nativeCancel()
    private external fun nativeGenerate(prompt: ByteArray, maxTokens: Int, temperature: Float, timeoutMs: Int, seed: Int): ByteArray

    /** Modeli yükler; başarılıysa null, değilse Türkçe hata. */
    @Synchronized
    fun load(path: String, nCtx: Int = HomeAiMath.N_CTX, nThreads: Int = HomeAiMath.N_THREADS): String? {
        libraryError?.let { return it }
        if (loadedPath == path) return null
        loadedPath = null
        val err = String(nativeLoad(path.toByteArray(Charsets.UTF_8), nCtx, nThreads), Charsets.UTF_8)
        if (err.isNotEmpty()) return err
        loadedPath = path
        return null
    }

    @Synchronized
    fun free() {
        if (libraryError != null) return
        nativeFree()
        loadedPath = null
    }

    fun cancel() {
        if (libraryError == null) nativeCancel()
    }

    /** maxTokens = 0: yalnızca istemi işler (önbelleği ısıtır). */
    fun generate(prompt: String, maxTokens: Int, temperature: Float = 0.5f, timeoutMs: Int = 150_000): Result {
        if (libraryError != null || loadedPath == null) return failed(libraryError ?: "model yüklü değil")
        val raw = String(nativeGenerate(prompt.toByteArray(Charsets.UTF_8), maxTokens, temperature, timeoutMs,
            (System.nanoTime() and 0x7fffffff).toInt()), Charsets.UTF_8)
        val j = try { JSONObject(raw) } catch (_: Exception) { return failed("cevap okunamadı") }
        return Result(
            ok = j.optBoolean("ok"),
            text = j.optString("text"),
            error = j.optString("error"),
            promptTokens = j.optInt("prompt_tokens"),
            reusedTokens = j.optInt("reused_tokens"),
            newTokens = j.optInt("new_tokens"),
            prefillMs = j.optLong("prefill_ms"),
            genMs = j.optLong("gen_ms"),
            stopped = j.optString("stopped")
        )
    }

    private fun failed(error: String) = Result(false, "", error, 0, 0, 0, 0, 0, "error")
}
