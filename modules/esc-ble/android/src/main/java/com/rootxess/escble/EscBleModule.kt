package com.rootxess.escble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Handler
import android.os.HandlerThread
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.android.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** Bluetooth приложения. Вся работа с Android идёт в одном потоке «esc-ble», поэтому события не обгоняют друг друга. */
@SuppressLint("MissingPermission")
class EscBleModule : Module() {
  private val thread = HandlerThread("esc-ble").apply { start() }
  private val handler = Handler(thread.looper)
  private val ble = handler.asCoroutineDispatcher()
  private val context: Context get() = requireNotNull(appContext.reactContext).applicationContext
  private val adapter: BluetoothAdapter? get() = context.getSystemService(BluetoothManager::class.java)?.adapter
  private var link: Link? = null

  private fun log(line: String) = sendEvent("log", mapOf("line" to line))

  private fun state() = when {
    adapter == null || !context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) -> "unsupported"
    adapter?.isEnabled == true -> "on"
    else -> "off"
  }

  private val power = object : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
      when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0)) {
        BluetoothAdapter.STATE_ON -> sendEvent("state", mapOf("state" to "on"))
        BluetoothAdapter.STATE_OFF -> {
          // О разрыве при выключении Bluetooth Android сообщает не всегда
          link?.dropped(0)
          sendEvent("state", mapOf("state" to "off"))
        }
      }
    }
  }

  private val scan = object : ScanCallback() {
    override fun onScanResult(type: Int, r: ScanResult) {
      val name = r.scanRecord?.deviceName ?: r.device.name ?: return
      val services = r.scanRecord?.serviceUuids.orEmpty().map { it.toString() }
      sendEvent("found", mapOf("id" to r.device.address, "name" to name, "rssi" to r.rssi, "services" to services))
    }

    override fun onScanFailed(code: Int) = sendEvent("scanFailed", mapOf("code" to code))
  }

  override fun definition() = ModuleDefinition {
    Name("EscBle")
    Events("state", "found", "scanFailed", "bytes", "lost", "swiped", "log")

    OnCreate {
      context.registerReceiver(power, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), null, handler)
      LinkService.onSwipe = {
        // Процесс живёт и после смахивания, поэтому сессия тоже должна узнать
        sendEvent("swiped", emptyMap())
        CoroutineScope(ble).launch { link?.close() }
      }
    }

    OnDestroy {
      context.unregisterReceiver(power)
      LinkService.onSwipe = null
      LinkService.stop(context)
      CoroutineScope(ble).launch {
        link?.close()
        thread.quitSafely()
      }
    }

    Function("state") { state() }

    AsyncFunction("enable") {
      appContext.throwingActivity.startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
    }

    AsyncFunction("startScan") Coroutine { ->
      withContext(ble) {
        val scanner = adapter?.bluetoothLeScanner ?: throw LinkError("OFF", "bluetooth is off")
        scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scan)
      }
    }

    AsyncFunction("stopScan") Coroutine { ->
      withContext(ble) { adapter?.bluetoothLeScanner?.stopScan(scan) }
    }

    AsyncFunction("connect") Coroutine { id: String, service: String, notify: String, write: String ->
      withContext(ble) {
        link?.close()
        val device = adapter?.getRemoteDevice(id) ?: throw LinkError("OFF", "bluetooth is off")
        val next = Link(
          context, device, handler,
          onBytes = { sendEvent("bytes", mapOf("bytes" to it)) },
          onLost = { sendEvent("lost", mapOf("status" to it)) },
          log = ::log
        )
        link = next
        next.open(UUID.fromString(service), UUID.fromString(notify), UUID.fromString(write))
      }
    }

    AsyncFunction("send") Coroutine { bytes: ByteArray, part: Int ->
      withContext(ble) { (link ?: throw LinkError("CLOSED", "no link")).send(bytes, part) }
    }

    AsyncFunction("disconnect") Coroutine { ->
      withContext(ble) { link?.close() }
    }

    AsyncFunction("hold") { title: String, text: String -> LinkService.start(context, title, text) }
    AsyncFunction("release") { LinkService.stop(context) }
  }
}
