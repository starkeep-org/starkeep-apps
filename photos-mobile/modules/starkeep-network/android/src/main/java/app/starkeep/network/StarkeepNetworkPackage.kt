package app.starkeep.network

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * Sets the limits when the process starts.
 *
 * A module's `OnCreate` is too late: `ExpoFetchModule` builds the client behind
 * `fetch` in its own `OnCreate`, and nothing fixes the order of the two modules.
 */
class StarkeepNetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) = NetworkLimits.install { application.cacheDir }
      },
    )
}
