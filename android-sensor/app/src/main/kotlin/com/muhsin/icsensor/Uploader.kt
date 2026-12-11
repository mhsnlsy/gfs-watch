package com.muhsin.icsensor

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

object Uploader {
    /** JSON'u Bearer anahtarıyla POST eder, HTTP kodunu döndürür. Ağ hatasında IOException atar. */
    fun post(url: String, token: String, json: String): Int {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.outputStream.use { it.write(json.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            // Gövdeyi tüket ki bağlantı temiz kapansın.
            try { (if (code in 200..299) conn.inputStream else conn.errorStream)?.use { it.readBytes() } } catch (_: IOException) {}
            return code
        } finally {
            conn.disconnect()
        }
    }
}
