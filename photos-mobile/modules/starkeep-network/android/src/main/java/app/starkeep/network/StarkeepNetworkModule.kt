package app.starkeep.network

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Tells JavaScript which limit the client has. [StarkeepNetworkPackage] sets it. */
class StarkeepNetworkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StarkeepNetwork")

    Constant("readLimitMs") { NetworkLimits.readLimitMs() }
  }
}
