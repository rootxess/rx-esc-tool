package com.rootxess.escble

import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactNativeHostHandler

/** Подсказывает React Native, откуда брать экраны. */
class ScreensPackage : Package {
  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> = listOf(
    object : ReactNativeHostHandler {
      override fun getJSBundleFile(useDeveloperSupport: Boolean): String? =
        if (useDeveloperSupport) null else Screens.pick(context.applicationContext)

      // Раз обработчик есть, Expo сам ошибку уже не бросает. Без падения не сработает возврат к экранам из APK
      override fun onReactInstanceException(useDeveloperSupport: Boolean, exception: Exception) {
        if (!useDeveloperSupport) throw exception
      }
    }
  )
}
