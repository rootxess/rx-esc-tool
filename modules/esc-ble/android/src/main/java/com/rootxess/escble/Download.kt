package com.rootxess.escble

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import kotlin.coroutines.coroutineContext

/**
 * Выпуски приложения на GitHub. Подпись APK сверит Android при установке. Новые экраны он не проверяет,
 * поэтому их описание подписано тем же ключом, что и APK, а файл сверяется по сумме из описания.
 */
object Download {
  private fun open(name: String): HttpURLConnection {
    val c = URL(URL(BuildConfig.UPDATES), name).openConnection() as HttpURLConnection
    c.connectTimeout = 10_000
    c.readTimeout = 20_000
    c.setRequestProperty("Accept-Encoding", "identity")
    if (c.responseCode != 200) {
      c.disconnect()
      throw IOException("$name: http ${c.responseCode}")
    }
    return c
  }

  private fun small(name: String): ByteArray {
    val c = open(name)
    try {
      return c.inputStream.use { s ->
        val out = s.readNBytesCompat(256 * 1024)
        if (s.read() >= 0) throw IOException("$name: too big")
        out
      }
    } finally {
      c.disconnect()
    }
  }

  private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
    val buf = ByteArray(max)
    var n = 0
    while (n < max) {
      val k = read(buf, n, max - n)
      if (k < 0) break
      n += k
    }
    return buf.copyOf(n)
  }

  @Suppress("DEPRECATION")
  private fun ownKey(context: Context): PublicKey {
    val pm = context.packageManager
    val cert = if (Build.VERSION.SDK_INT >= 28) {
      pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo!!.apkContentsSigners[0]
    } else {
      pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES).signatures!![0]
    }
    return CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(cert.toByteArray())).publicKey
  }

  /** Последний выпуск, как его описывает GitHub. */
  suspend fun latest(): String = withContext(Dispatchers.IO) { String(small(BuildConfig.LATEST)) }

  suspend fun release(context: Context): String = withContext(Dispatchers.IO) {
    val text = small("update.json")
    val sign = small("update.json.sig")
    val ok = Signature.getInstance("SHA256withRSA").run {
      initVerify(ownKey(context))
      update(text)
      verify(sign)
    }
    if (!ok) throw IOException("update.json: wrong signature")
    String(text)
  }

  suspend fun file(name: String, size: Long, sha256: String, to: File, got: (Long) -> Unit) = withContext(Dispatchers.IO) {
    require(Regex("[A-Za-z0-9._-]+").matches(name)) { "bad name $name" }
    to.parentFile!!.deleteRecursively()
    to.parentFile!!.mkdirs()
    val sum = MessageDigest.getInstance("SHA-256")
    val c = open(name)
    var n = 0L
    try {
      c.inputStream.use { input ->
        to.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            coroutineContext.ensureActive()
            val k = input.read(buf)
            if (k < 0) break
            n += k
            if (n > size) throw IOException("$name: longer than $size")
            sum.update(buf, 0, k)
            out.write(buf, 0, k)
            got(n)
          }
        }
      }
      val hex = sum.digest().joinToString("") { "%02x".format(it) }
      if (n != size || (sha256.isNotEmpty() && !hex.equals(sha256, true))) throw IOException("$name: wrong checksum")
    } catch (e: Throwable) {
      to.delete()
      throw e
    } finally {
      c.disconnect()
    }
  }
}
