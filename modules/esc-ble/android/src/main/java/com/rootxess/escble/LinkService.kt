package com.rootxess.escble

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/** Пока служба работает, Android не выгружает приложение и не рвёт связь при погасшем экране. */
class LinkService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val channel = NotificationChannel(CHANNEL, intent?.getStringExtra(TEXT), NotificationManager.IMPORTANCE_LOW)
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    val note = Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
      .setContentTitle(intent?.getStringExtra(TITLE))
      .setContentText(intent?.getStringExtra(TEXT))
      .setContentIntent(PendingIntent.getActivity(this, 0, packageManager.getLaunchIntentForPackage(packageName), PendingIntent.FLAG_IMMUTABLE))
      .setOngoing(true)
      .build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(1, note)
    return START_NOT_STICKY
  }

  /** Приложение смахнули из списка: контроллер надо освободить. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    onSwipe?.invoke()
    stopSelf()
  }

  companion object {
    private const val CHANNEL = "link"
    private const val TITLE = "title"
    private const val TEXT = "text"
    var onSwipe: (() -> Unit)? = null

    /** Зовём с открытого экрана: из фона Android запускать службу не даёт. */
    fun start(context: Context, title: String, text: String) {
      context.startService(Intent(context, LinkService::class.java).putExtra(TITLE, title).putExtra(TEXT, text))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, LinkService::class.java))
    }
  }
}
