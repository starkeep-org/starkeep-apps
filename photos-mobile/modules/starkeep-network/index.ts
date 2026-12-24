/**
 * The JavaScript face of {@link StarkeepNetworkModule}, which reports the limit
 * on silence that `NetworkLimits.kt` sets. `src/silence-limit.ts` judges it.
 */

import { requireOptionalNativeModule } from "expo";

export interface StarkeepNetwork {
  /** How long React Native's shared network client waits for a byte. 0 is no limit. */
  readonly readLimitMs: number;
}

/**
 * Null when the native module is not in the binary, such as in a development
 * client built before the module existed.
 */
export default requireOptionalNativeModule<StarkeepNetwork>("StarkeepNetwork");
