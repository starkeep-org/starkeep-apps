/**
 * Whether the network client behind `fetch` ends a request that goes silent.
 *
 * A native module sets the limit when the process starts (`NetworkLimits.kt`),
 * and an update of React Native or Expo can stop it from reaching the client
 * without breaking the build. The module therefore reports what the client uses,
 * and not what the module meant to set.
 *
 * The answer covers React Native's shared client. It says nothing about a `fetch`
 * that Expo would move to a client of its own.
 */
import type { StarkeepNetwork } from "../modules/starkeep-network";

/** What to log when a silent request would never end, or null when it ends. */
export function missingSilenceLimit(module: StarkeepNetwork | null): string | null {
  if (module === null) return "[network] StarkeepNetwork is not in this binary — a request that goes silent will not end";
  // OkHttp's 0 means no limit. A binary from before the constant reports undefined.
  if (module.readLimitMs > 0) return null;
  return "[network] the client behind fetch has no read limit — a request that goes silent will not end";
}
