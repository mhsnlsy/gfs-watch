package com.muhsin.istanbulhavasi.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max

object WeatherWidgetCharts {
    private const val GRID = 0x335B8192
    private const val MUTED = 0xFF91A9B8.toInt()
    private const val TEXT = 0xFFE5F0F5.toInt()
    private const val CYAN = 0xFF8EDBD2.toInt()
    private const val BLUE = 0xFF83C9EB.toInt()
    private val zone = ZoneId.of("Europe/Istanbul")
    private val tr = Locale("tr", "TR")

    fun temperatureHistory(context: Context, samples: List<HistorySample>): Bitmap =
        newBitmap(700, 210) { canvas ->
            drawHistoryBase(canvas, 700f, 210f)
            val now = System.currentTimeMillis()
            val start = now - 24 * 3_600_000L
            val valid = samples.filter { it.timeMillis in start..now && it.temperatureC != null }
                .sortedBy { it.timeMillis }
            if (valid.isEmpty()) {
                drawCentered(canvas, "Sıcaklık geçmişi bekleniyor", 350f, 112f)
                return@newBitmap
            }
            val minValue = (valid.minOf { it.temperatureC!! } - 1.0).toFloat()
            val maxValue = (valid.maxOf { it.temperatureC!! } + 1.0).toFloat()
            val low = if (maxValue - minValue < 2f) minValue - 1f else minValue
            val high = if (maxValue - minValue < 2f) maxValue + 1f else maxValue
            val left = 44f; val right = 16f; val top = 14f; val bottom = 32f
            val x = { time: Long -> left + ((time - start).toFloat() / (now - start)) * (700f - left - right) }
            val y = { value: Double -> top + ((high - value.toFloat()) / (high - low)) * (210f - top - bottom) }
            for (tick in 0..3) {
                val yy = top + tick * (210f - top - bottom) / 3f
                drawLine(canvas, left, yy, 700f - right, yy, GRID, 1.2f, true)
                drawText(canvas, String.format(tr, "%.0f°", high - (high - low) * tick / 3f), left - 8f, yy + 4f, MUTED, 18f, Paint.Align.RIGHT)
            }
            val bins = valid.groupBy { (it.timeMillis - start) / 1_800_000L }.toSortedMap()
                .mapNotNull { (index, rows) ->
                    val values = rows.mapNotNull { it.temperatureC }
                    if (values.isEmpty()) null else Triple(index, values.average(), rows)
                }
            val path = Path()
            bins.forEachIndexed { index, bin ->
                val time = start + bin.first * 1_800_000L + 900_000L
                if (index == 0) path.moveTo(x(time), y(bin.second)) else path.lineTo(x(time), y(bin.second))
            }
            val last = bins.last()
            val lastTime = start + last.first * 1_800_000L + 900_000L
            val area = Path(path)
            area.lineTo(x(lastTime), 210f - bottom)
            area.lineTo(x(start + bins.first().first * 1_800_000L + 900_000L), 210f - bottom)
            area.close()
            canvas.drawPath(area, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x338EDBD2 })
            bins.forEach { bin ->
                val time = start + bin.first * 1_800_000L + 900_000L
                val values = bin.third.mapNotNull { it.temperatureC }
                drawLine(canvas, x(time), y(values.max()), x(time), y(values.min()), 0xAA8EDBD2.toInt(), 2f)
            }
            drawLine(canvas, path, CYAN, 3f)
            drawCircle(canvas, x(lastTime), y(last.second), 5f, TEXT)
            for (i in 0..4) {
                val time = start + i * (now - start) / 4
                val label = Instant.ofEpochMilli(time).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm", tr))
                drawText(canvas, label, x(time), 204f, MUTED, 17f, Paint.Align.CENTER)
            }
        }

    fun rainHistory(context: Context, samples: List<HistorySample>): Bitmap =
        newBitmap(700, 210) { canvas ->
            drawHistoryBase(canvas, 700f, 210f)
            val now = System.currentTimeMillis()
            val hour = 3_600_000L
            val end = (now / hour) * hour + hour
            val start = end - 24 * hour
            val slots = samples.filter { it.timeMillis in start until end && it.rain1hMm != null }
                .groupBy { it.timeMillis / hour }
                .map { (_, rows) -> rows.maxBy { it.timeMillis } }
                .sortedBy { it.timeMillis }
            if (slots.isEmpty()) {
                drawCentered(canvas, "Yağış arşivi birikiyor", 350f, 112f)
                return@newBitmap
            }
            val maxValue = max(0.5, (slots.maxOfOrNull { it.rain1hMm ?: 0.0 } ?: 0.5) * 1.2)
            val left = 44f; val right = 16f; val top = 14f; val bottom = 32f
            val x = { time: Long -> left + ((time - start).toFloat() / (24f * hour)) * (700f - left - right) }
            val y = { value: Double -> top + ((maxValue - value) / maxValue).toFloat() * (210f - top - bottom) }
            for (tick in 0..2) {
                val value = maxValue * (2 - tick) / 2
                val yy = y(value)
                drawLine(canvas, left, yy, 700f - right, yy, GRID, 1.2f, true)
                drawText(canvas, String.format(tr, "%.1f", value), left - 8f, yy + 4f, MUTED, 18f, Paint.Align.RIGHT)
            }
            val path = Path()
            slots.forEachIndexed { index, sample ->
                if (index == 0) path.moveTo(x(sample.timeMillis), y(sample.rain1hMm!!))
                else path.lineTo(x(sample.timeMillis), y(sample.rain1hMm!!))
            }
            drawLine(canvas, path, BLUE, 2.8f)
            slots.forEach { sample -> drawCircle(canvas, x(sample.timeMillis), y(sample.rain1hMm!!), 3.7f, BLUE) }
            for (i in 0..4) {
                val time = start + i * 6 * hour
                val label = Instant.ofEpochMilli(time).atZone(zone).format(DateTimeFormatter.ofPattern("HH:mm", tr))
                drawText(canvas, label, x(time), 204f, MUTED, 17f, Paint.Align.CENTER)
            }
        }

    fun forecastTemperature(context: Context, runs: List<ForecastRun>): Bitmap =
        newBitmap(700, 220) { canvas ->
            drawHistoryBase(canvas, 700f, 220f)
            val now = System.currentTimeMillis()
            val end = now + 5 * 24 * 3_600_000L
            val validRuns = runs.filter { run -> run.points.any { it.temperatureC != null } }.takeLast(4)
            if (validRuns.isEmpty()) {
                drawCentered(canvas, "GFS sıcaklık grafiği bekleniyor", 350f, 116f)
                return@newBitmap
            }
            val allValues = validRuns.flatMap { run ->
                run.points.filter { it.timeMillis in now..end }.mapNotNull { it.temperatureC }
            }
            if (allValues.isEmpty()) {
                drawCentered(canvas, "GFS sıcaklık noktası bulunamadı", 350f, 116f)
                return@newBitmap
            }
            val minValue = (allValues.min() - 1.0).toFloat()
            val maxValue = (allValues.max() + 1.0).toFloat()
            val low = if (maxValue - minValue < 2f) minValue - 1f else minValue
            val high = if (maxValue - minValue < 2f) maxValue + 1f else maxValue
            val left = 42f; val right = 14f; val top = 34f; val bottom = 30f
            val x = { time: Long -> left + ((time - now).toFloat() / (end - now)) * (700f - left - right) }
            val y = { value: Double -> top + ((high - value.toFloat()) / (high - low)) * (220f - top - bottom) }
            for (tick in 0..3) {
                val yy = top + tick * (220f - top - bottom) / 3f
                drawLine(canvas, left, yy, 700f - right, yy, GRID, 1f, true)
                drawText(canvas, String.format(tr, "%.0f°", high - (high - low) * tick / 3f), left - 7f, yy + 4f, MUTED, 17f, Paint.Align.RIGHT)
            }
            val colors = listOf(0xFFB88DE5.toInt(), 0xFFEAC48A.toInt(), 0xFF7DD3D7.toInt(), 0xFF89BCE8.toInt())
            validRuns.forEachIndexed { index, run ->
                val points = run.points.filter { it.timeMillis in now..end && it.temperatureC != null }.sortedBy { it.timeMillis }
                if (points.size >= 2) {
                    val path = Path()
                    points.forEachIndexed { i, point ->
                        if (i == 0) path.moveTo(x(point.timeMillis), y(point.temperatureC!!))
                        else path.lineTo(x(point.timeMillis), y(point.temperatureC!!))
                    }
                    drawLine(canvas, path, colors[index], if (index == validRuns.lastIndex) 3f else 2.2f)
                }
                val legendX = 44f + index * 112f
                drawLine(canvas, legendX, 14f, legendX + 20f, 14f, colors[index], 4f)
                drawText(canvas, run.label, legendX + 28f, 19f, TEXT, 16f)
            }
            for (i in 0..5) {
                val time = now + i * 24 * 3_600_000L
                drawText(canvas, if (i == 0) "Şimdi" else "+$i gün", x(time), 214f, MUTED, 16f, Paint.Align.CENTER)
            }
        }

    private fun newBitmap(width: Int, height: Int, draw: (Canvas) -> Unit): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap))
        return bitmap
    }

    private fun drawHistoryBase(canvas: Canvas, width: Float, height: Float) {
        canvas.drawColor(0x00000000)
    }

    private fun drawCentered(canvas: Canvas, value: String, x: Float, y: Float) {
        drawText(canvas, value, x, y, MUTED, 22f, Paint.Align.CENTER)
    }

    private fun drawLine(canvas: Canvas, x1: Float, y1: Float, x2: Float, y2: Float, color: Int, width: Float, dashed: Boolean = false) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color; strokeWidth = width; style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND
            if (dashed) pathEffect = android.graphics.DashPathEffect(floatArrayOf(5f, 6f), 0f)
        }
        canvas.drawLine(x1, y1, x2, y2, paint)
    }

    private fun drawLine(canvas: Canvas, path: Path, color: Int, width: Float) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color; strokeWidth = width; style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        }
        canvas.drawPath(path, paint)
    }

    private fun drawCircle(canvas: Canvas, x: Float, y: Float, radius: Float, color: Int) {
        canvas.drawCircle(x, y, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color })
    }

    private fun drawText(canvas: Canvas, value: String, x: Float, y: Float, color: Int, size: Float, align: Paint.Align = Paint.Align.LEFT) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color; textSize = size; textAlign = align
            typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        }
        canvas.drawText(value, x, y, paint)
    }
}
