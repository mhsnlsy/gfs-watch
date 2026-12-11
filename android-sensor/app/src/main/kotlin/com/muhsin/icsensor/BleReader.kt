package com.muhsin.icsensor

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.ParcelUuid
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * LYWSD03MMC'den tek ölçüm okur. Çağıran iş parçacığını bloklar; ana iş parçacığında çağırmayın.
 *
 * Önce orijinal yazılımın GATT bildirimiyle dener (3 deneme), olmazsa özel yazılımın (ATC/pvvx)
 * reklam paketini dinler.
 */
@SuppressLint("MissingPermission")
class BleReader(private val context: Context) {

    fun readOnce(address: String): Reading {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter: BluetoothAdapter = manager.adapter ?: throw IOException("Bu cihazda Bluetooth yok")
        if (!adapter.isEnabled) throw IOException("Bluetooth kapalı")
        if (!BluetoothAdapter.checkBluetoothAddress(address)) throw IOException("Sensör adresi geçersiz")

        var lastError = "Sensöre ulaşılamadı"
        for (attempt in 1..3) {
            try {
                readViaGatt(adapter, address)?.let { return it }
            } catch (e: IOException) {
                lastError = e.message ?: lastError
            }
            if (attempt < 3) Thread.sleep(4000)
        }
        readViaAdvertisement(adapter, address)?.let { return it }
        throw IOException(lastError)
    }

    private fun readViaGatt(adapter: BluetoothAdapter, address: String): Reading? {
        val device = adapter.getRemoteDevice(address)
        val latch = CountDownLatch(1)
        val result = AtomicReference<Reading?>(null)
        val error = AtomicReference<String?>(null)

        fun handle(value: ByteArray?) {
            if (value == null || result.get() != null) return
            val reading = Decoder.fromStockNotification(value)
            if (reading != null) {
                result.set(reading)
                latch.countDown()
            }
        }

        val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    if (!gatt.discoverServices()) {
                        error.compareAndSet(null, "Servis keşfi başlatılamadı")
                        latch.countDown()
                    }
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    error.compareAndSet(null, "Bağlantı kurulamadı (durum $status)")
                    latch.countDown()
                }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                val characteristic = gatt.getService(SERVICE)?.getCharacteristic(CHARACTERISTIC)
                val cccd = characteristic?.getDescriptor(CCCD)
                if (characteristic == null || cccd == null) {
                    error.compareAndSet(null, "Sıcaklık servisi yok (özel yazılımlı sensör olabilir)")
                    latch.countDown()
                    return
                }
                gatt.setCharacteristicNotification(characteristic, true)
                val started = if (Build.VERSION.SDK_INT >= 33) {
                    gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothGatt.GATT_SUCCESS
                } else {
                    @Suppress("DEPRECATION")
                    run {
                        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        gatt.writeDescriptor(cccd)
                    }
                }
                if (!started) {
                    error.compareAndSet(null, "Bildirim açılamadı")
                    latch.countDown()
                }
            }

            override fun onCharacteristicChanged(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray
            ) = handle(value)

            @Deprecated("Android 12 ve eskisi için")
            override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
                @Suppress("DEPRECATION")
                handle(characteristic.value)
            }
        }

        val gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            ?: throw IOException("GATT bağlantısı başlatılamadı")
        try {
            latch.await(GATT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } finally {
            try { gatt.disconnect() } catch (_: Exception) {}
            try { gatt.close() } catch (_: Exception) {}
        }
        result.get()?.let { return it }
        throw IOException(error.get() ?: "Sensör zamanında yanıt vermedi")
    }

    /** Özel yazılımlı (ATC/pvvx) sensörler bağlantısız, reklam paketinde ölçüm yayınlar. */
    private fun readViaAdvertisement(adapter: BluetoothAdapter, address: String): Reading? {
        val scanner = adapter.bluetoothLeScanner ?: return null
        val latch = CountDownLatch(1)
        val result = AtomicReference<Reading?>(null)
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, scan: ScanResult) {
                val data = scan.scanRecord?.getServiceData(ENV_SENSING) ?: return
                val reading = Decoder.fromServiceData(data) ?: return
                if (result.compareAndSet(null, reading)) latch.countDown()
            }
        }
        val filter = ScanFilter.Builder().setDeviceAddress(address).build()
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(listOf(filter), settings, callback)
            latch.await(ADVERT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (_: Exception) {
            // izin/sistem hatası: ana hata mesajı zaten GATT'tan geliyor
        } finally {
            try { scanner.stopScan(callback) } catch (_: Exception) {}
        }
        return result.get()
    }

    companion object {
        private val SERVICE: UUID = UUID.fromString("ebe0ccb0-7a0a-4b0c-8a1a-6ff2997da3a6")
        private val CHARACTERISTIC: UUID = UUID.fromString("ebe0ccc1-7a0a-4b0c-8a1a-6ff2997da3a6")
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private val ENV_SENSING: ParcelUuid = ParcelUuid.fromString("0000181a-0000-1000-8000-00805f9b34fb")
        private const val GATT_TIMEOUT_SECONDS = 25L
        private const val ADVERT_TIMEOUT_SECONDS = 15L
    }
}
