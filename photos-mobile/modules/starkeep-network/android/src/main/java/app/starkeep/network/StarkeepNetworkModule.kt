package app.starkeep.network

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Tells JavaScript that this binary has the limits. [StarkeepNetworkPackage] sets them. */
class StarkeepNetworkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StarkeepNetwork")
  }
}
