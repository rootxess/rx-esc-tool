package com.rootxess.escble

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

/** Отдаёт другим приложениям только журнал или копию, которой делятся, и скачанный APK для установщика. */
class FilesProvider : FileProvider(R.xml.esc_files) {
  companion object {
    private fun uri(context: Context, file: File): Uri = getUriForFile(context, "${context.packageName}.files", file)

    fun share(context: Context, name: String, text: String): Intent {
      val dir = File(context.cacheDir, "share")
      dir.deleteRecursively()
      dir.mkdirs()
      val uri = uri(context, File(dir, name).apply { writeText(text) })
      val send = Intent(Intent.ACTION_SEND)
        .setType("text/plain")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      // Без clipData право на чтение не доходит через окно выбора
      send.clipData = ClipData.newRawUri(null, uri)
      return Intent.createChooser(send, null)
    }

    fun install(context: Context, apk: File): Intent = Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri(context, apk), "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }
}
