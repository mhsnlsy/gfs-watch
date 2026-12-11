package com.muhsin.icsensor

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Önizlemesiz tek fotoğraf (Camera2, ek bağımlılık yok). Önce küçük bir görüntü akışıyla
 * pozlama/beyaz dengesi oturtulur, sonra JPEG çekilir. Çağıran iş parçacığını bloklar.
 */
class PhotoTaker(private val context: Context) {

    fun hasPermission(): Boolean =
        context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    @Throws(IOException::class)
    fun capture(useFront: Boolean, extraRotation: Int): ByteArray {
        if (!hasPermission()) throw IOException("kamera izni verilmemiş (uygulamada \"Kamera iznini ver\")")
        val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val cameraId = try { pickCamera(manager, useFront) } catch (e: CameraAccessException) { throw IOException(accessMessage(e)) }
            ?: throw IOException(if (useFront) "ön kamera bulunamadı" else "arka kamera bulunamadı")
        val chars = manager.getCameraCharacteristics(cameraId)
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            ?: throw IOException("kamera boyutları okunamadı")
        val jpegSize = chooseJpeg(map.getOutputSizes(ImageFormat.JPEG) ?: emptyArray())
            ?: throw IOException("kamera JPEG desteklemiyor")
        val previewSize = choosePreview(map.getOutputSizes(ImageFormat.YUV_420_888) ?: emptyArray())
            ?: throw IOException("kamera önizleme boyutu yok")
        val sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
        val afModes = chars.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES) ?: IntArray(0)
        val continuousAf = afModes.contains(CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)

        val thread = HandlerThread("ev-foto").apply { start() }
        val handler = Handler(thread.looper)
        val jpegReader = ImageReader.newInstance(jpegSize.width, jpegSize.height, ImageFormat.JPEG, 2)
        val previewReader = ImageReader.newInstance(previewSize.width, previewSize.height, ImageFormat.YUV_420_888, 3)
        previewReader.setOnImageAvailableListener({ r -> try { r.acquireLatestImage()?.close() } catch (_: Exception) {} }, handler)

        val result = AtomicReference<ByteArray?>(null)
        val error = AtomicReference<String?>(null)
        val done = CountDownLatch(1)
        jpegReader.setOnImageAvailableListener({ r ->
            try {
                r.acquireNextImage()?.use { image ->
                    val buffer = image.planes[0].buffer
                    val bytes = ByteArray(buffer.remaining())
                    buffer.get(bytes)
                    result.set(bytes)
                }
            } catch (e: Exception) {
                error.set("fotoğraf okunamadı: ${e.message}")
            }
            done.countDown()
        }, handler)

        val device = AtomicReference<CameraDevice?>(null)
        val session = AtomicReference<CameraCaptureSession?>(null)
        try {
            val opened = CountDownLatch(1)
            manager.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) { device.set(camera); opened.countDown() }
                override fun onDisconnected(camera: CameraDevice) {
                    camera.close(); error.compareAndSet(null, "kamera bağlantısı koptu"); opened.countDown(); done.countDown()
                }
                override fun onError(camera: CameraDevice, code: Int) {
                    camera.close(); error.compareAndSet(null, deviceErrorMessage(code)); opened.countDown(); done.countDown()
                }
            }, handler)
            if (!opened.await(8, TimeUnit.SECONDS)) throw IOException("kamera açılamadı (zaman aşımı)")
            val camera = device.get() ?: throw IOException(error.get() ?: "kamera açılamadı")

            val configured = CountDownLatch(1)
            @Suppress("DEPRECATION")
            camera.createCaptureSession(listOf(previewReader.surface, jpegReader.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) { session.set(s); configured.countDown() }
                override fun onConfigureFailed(s: CameraCaptureSession) {
                    error.compareAndSet(null, "kamera oturumu kurulamadı"); configured.countDown()
                }
            }, handler)
            if (!configured.await(8, TimeUnit.SECONDS)) throw IOException("kamera oturumu kurulamadı (zaman aşımı)")
            val s = session.get() ?: throw IOException(error.get() ?: "kamera oturumu kurulamadı")

            // Pozlamanın oturması için kısa önizleme akışı (en fazla ~3 sn; gece daha uzun sürebilir).
            val settled = CountDownLatch(1)
            var frames = 0
            val preview = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(previewReader.surface)
                set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                if (continuousAf) set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            }.build()
            s.setRepeatingRequest(preview, object : CameraCaptureSession.CaptureCallback() {
                override fun onCaptureCompleted(cs: CameraCaptureSession, request: CaptureRequest, r: TotalCaptureResult) {
                    frames++
                    val ae = r.get(CaptureResult.CONTROL_AE_STATE)
                    val aeDone = ae == null || ae == CaptureResult.CONTROL_AE_STATE_CONVERGED ||
                        ae == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED || ae == CaptureResult.CONTROL_AE_STATE_LOCKED
                    if (frames >= 12 && aeDone) settled.countDown()
                }
            }, handler)
            settled.await(3500, TimeUnit.MILLISECONDS)

            val still = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                addTarget(jpegReader.surface)
                set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                if (continuousAf) set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                set(CaptureRequest.JPEG_ORIENTATION, HomeBotMath.jpegOrientation(sensorOrientation, useFront, extraRotation))
                set(CaptureRequest.JPEG_QUALITY, 85.toByte())
            }.build()
            s.stopRepeating()
            s.capture(still, null, handler)
            if (!done.await(10, TimeUnit.SECONDS)) throw IOException("fotoğraf zaman aşımına uğradı")
            return result.get() ?: throw IOException(error.get() ?: "fotoğraf alınamadı")
        } catch (e: CameraAccessException) {
            throw IOException(accessMessage(e))
        } catch (e: SecurityException) {
            throw IOException("telefon arka planda kameraya izin vermedi; uygulamayı açıp Durdur ve Başlat'a basın")
        } catch (e: IllegalStateException) {
            throw IOException("kamera kullanılamadı: ${e.message}")
        } finally {
            try { session.get()?.close() } catch (_: Exception) {}
            try { device.get()?.close() } catch (_: Exception) {}
            try { jpegReader.close() } catch (_: Exception) {}
            try { previewReader.close() } catch (_: Exception) {}
            thread.quitSafely()
        }
    }

    private fun pickCamera(manager: CameraManager, front: Boolean): String? {
        val wanted = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
        return manager.cameraIdList.firstOrNull {
            manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == wanted
        }
    }

    /** Telegram için yeterli: uzun kenarı 2048 pikseli geçmeyen en büyük boyut. */
    private fun chooseJpeg(sizes: Array<Size>): Size? {
        if (sizes.isEmpty()) return null
        val fitting = sizes.filter { maxOf(it.width, it.height) <= 2048 }
        return (if (fitting.isNotEmpty()) fitting.maxByOrNull { it.width.toLong() * it.height }
        else sizes.minByOrNull { it.width.toLong() * it.height })
    }

    private fun choosePreview(sizes: Array<Size>): Size? {
        if (sizes.isEmpty()) return null
        val target = 640L * 480L
        return sizes.filter { maxOf(it.width, it.height) <= 1280 }.ifEmpty { sizes.toList() }
            .minByOrNull { kotlin.math.abs(it.width.toLong() * it.height - target) }
    }

    private fun deviceErrorMessage(code: Int): String = when (code) {
        CameraDevice.StateCallback.ERROR_CAMERA_IN_USE -> "kamera başka bir uygulamada kullanımda"
        CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE -> "açık kamera sayısı sınırda"
        CameraDevice.StateCallback.ERROR_CAMERA_DISABLED -> "telefon arka planda kameraya izin vermedi; uygulamayı açıp Durdur ve Başlat'a basın"
        CameraDevice.StateCallback.ERROR_CAMERA_DEVICE -> "kamera donanım hatası"
        CameraDevice.StateCallback.ERROR_CAMERA_SERVICE -> "kamera servisi hatası; telefonu yeniden başlatmak gerekebilir"
        else -> "kamera hatası ($code)"
    }

    private fun accessMessage(e: CameraAccessException): String = when (e.reason) {
        CameraAccessException.CAMERA_DISABLED -> "telefon arka planda kameraya izin vermedi; uygulamayı açıp Durdur ve Başlat'a basın"
        CameraAccessException.CAMERA_IN_USE -> "kamera başka bir uygulamada kullanımda"
        CameraAccessException.MAX_CAMERAS_IN_USE -> "açık kamera sayısı sınırda"
        CameraAccessException.CAMERA_DISCONNECTED -> "kamera bağlantısı koptu"
        else -> "kamera hatası: ${e.message}"
    }
}
