package com.muhsin.icsensor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class BulletinTest {
    private val istanbul = ZoneId.of("Europe/Istanbul")

    private fun at(text: String): Long = ZonedDateTime.parse(text).toInstant().toEpochMilli()

    @Test
    fun nextTriggerIsTodayWhenTimeNotPassed() {
        val now = at("2026-12-12T06:30:00+03:00[Europe/Istanbul]")
        assertEquals(at("2026-12-12T08:00:00+03:00[Europe/Istanbul]"), Bulletin.nextTriggerMillis(now, 8, 0, istanbul))
    }

    @Test
    fun nextTriggerIsTomorrowWhenTimePassedOrImminent() {
        val tomorrow = at("2026-12-13T08:00:00+03:00[Europe/Istanbul]")
        assertEquals(tomorrow, Bulletin.nextTriggerMillis(at("2026-12-12T09:15:00+03:00[Europe/Istanbul]"), 8, 0, istanbul))
        // Alarm tam 08:00'de çalarken yeniden kurulursa aynı ana değil yarına kurulur.
        assertEquals(tomorrow, Bulletin.nextTriggerMillis(at("2026-12-12T08:00:00+03:00[Europe/Istanbul]"), 8, 0, istanbul))
        assertEquals(tomorrow, Bulletin.nextTriggerMillis(at("2026-12-12T07:59:45+03:00[Europe/Istanbul]"), 8, 0, istanbul))
    }

    @Test
    fun clockLabelPadsDigits() {
        assertEquals("08:05", Bulletin.clockLabel(8, 5))
        assertEquals("21:30", Bulletin.clockLabel(21, 30))
    }

    @Test
    fun speechChunksKeepParagraphsAndSplitLongOnes() {
        val long = (1..30).joinToString(" ") { "Bu $it numaralı cümledir." }
        val chunks = Bulletin.speechChunks("Günaydın.\n\n$long\nİyi günler.", maxChars = 120)
        assertEquals("Günaydın.", chunks.first())
        assertEquals("İyi günler.", chunks.last())
        assertTrue(chunks.all { it.length <= 120 })
        assertEquals(long, chunks.subList(1, chunks.size - 1).joinToString(" "))
    }

    @Test
    fun speechChunksOfBlankTextIsEmpty() {
        assertTrue(Bulletin.speechChunks("  \n \n").isEmpty())
    }
}
