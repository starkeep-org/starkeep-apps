/** The phone's conditions, read from the real modules. Cannot run under Node; `device-state.ts` holds the rules. */

import { Paths } from "expo-file-system";
import * as Network from "expo-network";
import {
  readDeviceState,
  readPhoneConditions,
  type DeviceStateDeps,
  type NetworkSnapshot,
  type PhoneConditions,
} from "./device-state";
import type { DeviceState } from "./job-graph";

const REAL_DEVICE: DeviceStateDeps = {
  network: {
    getNetworkState: () => Network.getNetworkStateAsync(),
    getIpAddress: () => Network.getIpAddressAsync(),
  },
  disk: {
    readDisk: () => ({
      availableBytes: Paths.availableDiskSpace,
      totalBytes: Paths.totalDiskSpace,
    }),
  },
};

/**
 * The device conditions, read from the real modules.
 *
 * One reader for everything, so the screen shows the same reading the tick decides on. Two
 * readers with two sources is how a debug panel comes to disagree with the
 * scheduler it is meant to explain.
 */
export function readRealDeviceState(): Promise<DeviceState> {
  return readDeviceState(REAL_DEVICE);
}

/** {@link readRealDeviceState} and the network's key, for the open app. See `readPhoneConditions`. */
export function readRealConditions(event?: NetworkSnapshot): Promise<PhoneConditions> {
  return readPhoneConditions(REAL_DEVICE, event);
}
