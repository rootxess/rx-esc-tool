package com.rootxess.escble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import android.os.Handler
import expo.modules.kotlin.exception.CodedException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

internal class LinkError(code: String, message: String) : CodedException(code, message, null)

private val CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
private const val OPEN_MS = 12_000L
private const val STEP_MS = 5_000L

/**
 * Одно подключение, одноразовое. Все методы и ответы Android идут в потоке [handler].
 * Android выполняет одну операцию GATT за раз: следующая ждёт ответа на прежнюю.
 */
@SuppressLint("MissingPermission")
internal class Link(
  private val context: Context,
  private val device: BluetoothDevice,
  private val handler: Handler,
  private val onBytes: (ByteArray) -> Unit,
  private val onLost: (Int) -> Unit,
  private val log: (String) -> Unit
) : BluetoothGattCallback() {
  private var gatt: BluetoothGatt? = null
  private var write: BluetoothGattCharacteristic? = null
  private var step: CompletableDeferred<Unit>? = null
  private var gone: CompletableDeferred<Unit>? = null
  private var ready = false
  private var closed = false
  private val turn = Mutex()

  suspend fun open(service: UUID, notifyId: UUID, writeId: UUID) {
    try {
      withTimeout(OPEN_MS) {
        connect()
        step("discover") { alive().discoverServices() }
        val g = alive()
        log("services " + g.services.joinToString(" ") { it.uuid.short() })
        val chars = g.getService(service)?.characteristics.orEmpty()
        for (c in chars) log("${c.uuid.short()} properties ${c.properties}")
        val notify = chars.find { it.uuid == notifyId }
        val cccd = notify?.getDescriptor(CCCD)
        write = chars.find { it.uuid == writeId }
        if (notify == null || cccd == null || write == null) throw LinkError("NO_SERVICE", "no ${notifyId.short()} or ${writeId.short()}")
        g.setCharacteristicNotification(notify, true)
        step("subscribe") { alive().put(cccd) }
        alive().requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
      }
      alive()
      ready = true
    } catch (e: TimeoutCancellationException) {
      close()
      throw LinkError("TIMEOUT", "no link in $OPEN_MS ms")
    } catch (e: Throwable) {
      close()
      throw e
    }
  }

  /** Android иногда отказывает сразу, обычно со статусом 133. Повтор помогает. */
  private suspend fun connect() {
    var tries = 0
    while (true) {
      try {
        return step("connect") {
          gatt = device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE, BluetoothDevice.PHY_LE_1M_MASK, handler)
          gatt != null
        }
      } catch (e: LinkError) {
        log("connect: ${e.message}")
        if (closed || ++tries == 3) throw e
        delay(300)
      }
    }
  }

  suspend fun send(bytes: ByteArray, part: Int) = turn.withLock {
    if (!ready) throw LinkError("CLOSED", "no link")
    try {
      withTimeout(STEP_MS) {
        for (from in bytes.indices step part) step("write") { alive().put(write!!, bytes.copyOfRange(from, minOf(from + part, bytes.size))) }
      }
    } catch (e: TimeoutCancellationException) {
      // Поздний ответ Android засчитал бы чужую запись, поэтому такую связь не продолжаем
      dropped(-1)
      throw LinkError("TIMEOUT", "write got no answer")
    }
  }

  suspend fun close() {
    closed = true
    val g = gatt
    if (g != null) {
      val open = step == null
      val done = CompletableDeferred<Unit>().also { gone = it }
      ready = false
      g.disconnect()
      if (open) withTimeoutOrNull(2_000) { done.await() }
    }
    drop(LinkError("CLOSED", "closed"))
  }

  /** Связь пропала сама. */
  fun dropped(status: Int) {
    val was = ready
    drop(LinkError("DROPPED", "status $status"))
    if (was) onLost(status)
  }

  private fun drop(why: LinkError) {
    ready = false
    gatt?.close()
    gatt = null
    write = null
    step?.completeExceptionally(why)
    step = null
    gone?.complete(Unit)
  }

  private fun alive() = gatt ?: throw LinkError("DROPPED", "no link")

  private suspend fun step(name: String, start: () -> Boolean) {
    if (closed) throw LinkError("CLOSED", "closed")
    val answer = CompletableDeferred<Unit>().also { step = it }
    if (!start()) {
      step = null
      throw LinkError("REFUSED", "$name refused")
    }
    answer.await()
  }

  private fun answered(name: String, status: Int) {
    val s = step ?: return
    step = null
    if (status == BluetoothGatt.GATT_SUCCESS) s.complete(Unit) else s.completeExceptionally(LinkError("STATUS", "$name status $status"))
  }

  override fun onConnectionStateChange(g: BluetoothGatt, status: Int, state: Int) {
    if (g !== gatt) return
    log("link state $state status $status")
    if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) answered("connect", status)
    else if (state == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) dropped(status)
  }

  override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = answered("discover", status)
  override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) = answered("subscribe", status)
  override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) = answered("write", status)

  override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
    if (g === gatt) onBytes(value)
  }

  /** До Android 13 система зовёт этот вариант. */
  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
    if (g === gatt) onBytes(c.value.copyOf())
  }

  @Suppress("DEPRECATION")
  private fun BluetoothGatt.put(c: BluetoothGattCharacteristic, bytes: ByteArray): Boolean {
    val quick = c.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0
    val type = if (quick) BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
    if (Build.VERSION.SDK_INT >= 33) return writeCharacteristic(c, bytes, type) == BluetoothStatusCodes.SUCCESS
    c.writeType = type
    c.value = bytes
    return writeCharacteristic(c)
  }

  @Suppress("DEPRECATION")
  private fun BluetoothGatt.put(d: BluetoothGattDescriptor): Boolean {
    val on = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
    if (Build.VERSION.SDK_INT >= 33) return writeDescriptor(d, on) == BluetoothStatusCodes.SUCCESS
    d.value = on
    return writeDescriptor(d)
  }

  private fun UUID.short() = toString().substring(4, 8)
}
