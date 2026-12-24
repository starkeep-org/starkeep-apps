/**
 * The JavaScript face of {@link StarkeepNetworkModule}, which has no call: the
 * module's presence says that the binary ends a request that goes silent. The
 * limits themselves live in `NetworkLimits.kt`.
 */

import { requireOptionalNativeModule } from "expo";

/**
 * Null when the native module is not in the binary, such as in a development
 * client built before the module existed. `src/platform.ts` logs that case.
 */
export default requireOptionalNativeModule<object>("StarkeepNetwork");
