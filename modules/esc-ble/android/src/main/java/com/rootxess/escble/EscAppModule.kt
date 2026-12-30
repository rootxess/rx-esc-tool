package com.rootxess.escble

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.os.SystemClock
import android.util.AtomicFile
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.io.File

/** Всё, что не Bluetooth: файлы приложения, поворот экрана, «Поделиться», обновление. */
class EscAppModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext).applicationContext
  private var loading: Job? = null

  private fun stored(key: String): AtomicFile {
    require(Regex("[a-z]+").matches(key)) { "bad key $key" }
    val dir = File(context.filesDir, "store")
    dir.mkdirs()
    return AtomicFile(File(dir, "$key.json"))
  }

  override fun definition() = ModuleDefinition {
    Name("EscApp")
    Events("loaded")

    Constant("native") { BuildConfig.NATIVE }

    Function("read") { key: String ->
      val f = stored(key)
      if (f.baseFile.exists()) String(f.readFully()) else null
    }

    // Синхронно: перед отправкой в контроллер запись о ней уже должна лежать на диске
    Function("write") { key: String, text: String ->
      val f = stored(key)
      val out = f.startWrite()
      try {
        out.write(text.toByteArray())
        f.finishWrite(out)
      } catch (e: Exception) {
        f.failWrite(out)
        throw e
      }
    }

    AsyncFunction("orient") { mode: String ->
      appContext.throwingActivity.requestedOrientation = when (mode) {
        "free" -> ActivityInfo.SCREEN_ORIENTATION_USER
        "wide" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        else -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
      }
    }.runOnQueue(Queues.MAIN)

    Function("copy") { text: String ->
      val board = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      board.setPrimaryClip(ClipData.newPlainText(null, text))
    }

    AsyncFunction("share") { name: String, text: String ->
      appContext.throwingActivity.startActivity(FilesProvider.share(context, name, text))
    }

    Function("screens") { mapOf("running" to Screens.running(), "bad" to Screens.bad(context), "apk" to Screens.apkBuild(context)) }
    AsyncFunction("confirm") { Screens.confirm(context) }
    AsyncFunction("latest") Coroutine { -> Download.latest() }
    AsyncFunction("release") Coroutine { -> Download.release(context) }

    AsyncFunction("load") Coroutine { kind: String, name: String, size: Long, sha256: String ->
      val to = File(context.cacheDir, "$kind/$name")
      coroutineScope {
        var last = 0L
        val job = launch {
          Download.file(name, size, sha256, to) { got ->
            val now = SystemClock.elapsedRealtime()
            if (now - last > 200) {
              last = now
              sendEvent("loaded", mapOf("got" to got))
            }
          }
        }
        loading = job
        job.join()
        loading = null
        if (!to.isFile) throw java.io.IOException("$name: stopped")
      }
    }
    Function("stopLoad") { loading?.cancel() }

    AsyncFunction("useScreens") { name: String, build: Int, native: String ->
      val zip = File(context.cacheDir, "screens/$name")
      Screens.put(context, build, native, zip)
      zip.delete()
    }
    AsyncFunction("restart") {
      val open = context.packageManager.getLaunchIntentForPackage(context.packageName)!!
      LinkService.stop(context)
      context.startActivity(Intent.makeRestartActivityTask(open.component))
      Runtime.getRuntime().exit(0)
    }
    AsyncFunction("install") { name: String ->
      appContext.throwingActivity.startActivity(FilesProvider.install(context, File(context.cacheDir, "apk/$name")))
    }
  }
}
