package app.starkeep.avif

import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * How Expo runs [StillAvifDecoding] when the app starts. Expo's autolinking finds
 * this class by its file's name, which must end in `Package.kt`.
 */
class StarkeepAvifPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(StillAvifDecoding)
}
