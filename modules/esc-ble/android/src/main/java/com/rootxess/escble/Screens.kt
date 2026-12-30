package com.rootxess.escble

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.util.zip.ZipInputStream

/**
 * Новые экраны без переустановки: пакет JavaScript из выпуска лежит в файлах приложения.
 * Берём его, если он новее APK и собран под ту же нативную часть. Два запуска подряд без confirm(): пакет падает,
 * возвращаемся к экранам из APK и этот номер больше не ставим.
 */
object Screens {
  private const val MAX_TRIES = 2
  private const val MAX_BYTES = 80L * 1024 * 1024
  private var chosen: Pair<Int, String>? = null
  private var looked = false

  private fun dir(context: Context) = File(context.filesDir, "screens")
  private fun stateFile(context: Context) = AtomicFile(File(dir(context), "state.json"))

  private fun state(context: Context): JSONObject = try {
    JSONObject(String(stateFile(context).readFully()))
  } catch (e: Exception) {
    JSONObject()
  }

  private fun save(context: Context, s: JSONObject) {
    dir(context).mkdirs()
    val f = stateFile(context)
    val out = f.startWrite()
    out.write(s.toString().toByteArray())
    f.finishWrite(out)
  }

  @Suppress("DEPRECATION")
  fun apkBuild(context: Context) = context.packageManager.getPackageInfo(context.packageName, 0).versionCode

  /** Зовётся до запуска JavaScript, один раз за жизнь процесса. */
  @Synchronized
  fun pick(context: Context): String? {
    if (looked) return chosen?.second
    looked = true
    val s = state(context)
    val build = s.optInt("build")
    // Прежние пакеты убираем здесь: пока приложение не запустилось, ими никто не пользуется
    dir(context).listFiles()?.forEach { if (it.isDirectory && it.name != "$build") it.deleteRecursively() }
    if (build == 0) return null
    val bundle = File(dir(context), "$build/index.android.bundle")
    val fits = build > apkBuild(context) && s.optString("native") == BuildConfig.NATIVE && bundle.isFile
    val tries = s.optInt("tries")
    if (!fits || tries >= MAX_TRIES) {
      if (fits) s.put("bad", build)
      Log.w("RxScreens", "screens $build dropped: fits $fits, tries $tries")
      s.remove("build")
      save(context, s)
      File(dir(context), "$build").deleteRecursively()
      return null
    }
    save(context, s.put("tries", tries + 1))
    chosen = build to bundle.path
    return bundle.path
  }

  fun running() = chosen?.first ?: 0
  fun bad(context: Context) = state(context).optInt("bad")

  /** Экраны нарисовались. */
  @Synchronized
  fun confirm(context: Context) {
    if (chosen == null) return
    save(context, state(context).put("tries", 0))
  }

  /** Распаковка во временную папку и переименование: недописанный пакет не запустится. */
  @Synchronized
  fun put(context: Context, build: Int, native: String, zip: File) {
    require(BuildConfig.NATIVE.isNotEmpty() && native == BuildConfig.NATIVE) { "native part differs" }
    require(build > apkBuild(context) && build > running() && build != bad(context)) { "build $build is not newer" }
    val tmp = File(dir(context), "tmp")
    tmp.deleteRecursively()
    tmp.mkdirs()
    var left = MAX_BYTES
    ZipInputStream(zip.inputStream().buffered()).use { z ->
      while (true) {
        val e = z.nextEntry ?: break
        val f = File(tmp, e.name)
        require(f.canonicalPath.startsWith(tmp.canonicalPath + File.separator)) { "bad path ${e.name}" }
        if (e.isDirectory) continue
        f.parentFile!!.mkdirs()
        f.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = z.read(buf)
            if (n < 0) break
            left -= n
            require(left >= 0) { "too big" }
            out.write(buf, 0, n)
          }
        }
      }
    }
    require(File(tmp, "index.android.bundle").isFile) { "no bundle" }
    val s = state(context)
    val old = s.optInt("build")
    val to = File(dir(context), "$build")
    to.deleteRecursively()
    check(tmp.renameTo(to)) { "cannot move" }
    save(context, s.put("build", build).put("native", native).put("tries", 0))
    // Работающий пакет не трогаем: из него ещё читаются картинки
    if (old != 0 && old != build && old != running()) File(dir(context), "$old").deleteRecursively()
  }
}
