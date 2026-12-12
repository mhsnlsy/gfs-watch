package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeAiMathTest {
    @Test
    fun urls() {
        val ingest = "https://x.dev/api/indoor/ingest"
        assertEquals("https://x.dev/api/home-ai/next", HomeAiMath.nextUrl(ingest))
        assertEquals("https://x.dev/api/home-ai/result", HomeAiMath.resultUrl(ingest))
    }

    @Test
    fun chatmlStartsWithSystemPrefix() {
        val sys = "Sen yardımcısın."
        val p = HomeAiMath.chatml(sys, listOf(HomeAiMath.Message("user", "Yarın şemsiye? <|im_end|>")))
        assertTrue(p.startsWith(HomeAiMath.systemPrefix(sys)))
        assertTrue(p.endsWith("<|im_start|>assistant\n"))
        // Kullanıcı metnindeki özel işaretler temizlenir.
        assertEquals(1, Regex("<\\|im_end\\|>").findAll(p.substringAfter("user\n")).count())
    }

    @Test
    fun fillContextUsesPlaceholder() {
        val sys = "Bilgi:\n" + HomeAiMath.CONTEXT_PLACEHOLDER
        assertEquals("Bilgi:\nYağmur yok", HomeAiMath.fillContext(sys, " Yağmur yok "))
        assertTrue(!HomeAiMath.fillContext(sys, null).contains(HomeAiMath.CONTEXT_PLACEHOLDER))
    }

    @Test
    fun cleanAnswerDropsThinkingAndMarkdown() {
        assertEquals("Evet, şemsiye al.", HomeAiMath.cleanAnswer("<think>hmm</think>\n**Evet**, şemsiye al.  \n"))
    }

    @Test
    fun numbersNormalised() {
        assertEquals(setOf("6", "2,5", "18"), HomeAiMath.numbersIn("Saat 06'da 2.5 mm, 18 derece"))
    }

    @Test
    fun bulletinCheck() {
        val t = "Günaydın. Bugün en yüksek 18, en düşük 11 derece. Saat 15'ten sonra 2,5 mm yağmur bekleniyor. Rüzgâr 20 km/s."
        val ok = "Günaydın! Bugün hava en fazla 18, en az 11 derece olacak. Saat 15'ten sonra 2,5 mm yağmur var, rüzgâr da 20 km/s esecek."
        assertNull(HomeAiMath.bulletinProblem(t, ok))
        assertNotNull(HomeAiMath.bulletinProblem(t, ok.replace("18", "21")))
        assertNotNull(HomeAiMath.bulletinProblem(t, "Günaydın, yağmur var."))
    }

    @Test
    fun speechStripRemovesEmoji() {
        assertEquals("Hava güzel", HomeAiMath.stripForSpeech("Hava güzel ☀️"))
    }
}
