/** A member who keeps Photos open: the real schedule over a real node, on a phone whose network a test scripts. */
import { vi } from "vitest";
import { readPages } from "../../src/library-pages";
import type { MobileNode } from "../../src/node";
import { readPhoneConditions, type NetworkSnapshot } from "../../src/work/device-state";
import { createNotices } from "../../src/work/notices";
import { createOpenAppSync, type ExchangeRequest, type OpenAppSync } from "../../src/work/open-app-sync";
import type { SyncChannel } from "../../src/node";
import type { FakeNoticeCloud } from "./fake-notice-cloud";
import { PHONE_NODE_ID } from "./phone";

export const WIFI: NetworkSnapshot = { type: "WIFI", isConnected: true, isInternetReachable: true };
export const MOBILE_DATA: NetworkSnapshot = { type: "CELLULAR", isConnected: true, isInternetReachable: true };
export const NO_NETWORK: NetworkSnapshot = { type: "NONE", isConnected: false, isInternetReachable: false };

/** Photos on `phone`, not yet in the foreground. */
export function openPhotos(
  phone: MobileNode,
  options: {
    /** The network that the phone reports when asked. */
    readonly network: () => NetworkSnapshot;
    readonly notices?: FakeNoticeCloud;
    readonly onExchange?: (channel: SyncChannel, request: ExchangeRequest) => void;
    readonly retryMissingFiles?: () => void;
  },
): OpenAppSync {
  const { notices, retryMissingFiles = () => undefined } = options;
  return createOpenAppSync({
    node: phone,
    exchange: (channel, request) => {
      options.onExchange?.(channel, request);
      return channel === "photos" ? phone.syncPhotos(request) : phone.syncDrive(request);
    },
    readConditions: (event) =>
      readPhoneConditions(
        {
          network: { getNetworkState: async () => options.network(), getIpAddress: async () => "10.0.0.7" },
          disk: { readDisk: () => ({ availableBytes: 50, totalBytes: 100 }) },
          power: { getPowerState: async () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: false }) },
        },
        event,
      ),
    retryMissingFiles,
    ...(notices
      ? {
          notices: (sync) =>
            createNotices({
              cloud: phone.notices!,
              nodeId: PHONE_NODE_ID,
              sync,
              retryMissingFiles,
              createSocket: notices.createSocket,
            }),
        }
      : {}),
  });
}

/** Time passes, a second at a time. */
export async function pass(seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) await vi.advanceTimersByTimeAsync(1_000);
}

/** The photos in the grid, by record id. A blurred preview counts. */
export async function photosInGrid(phone: MobileNode): Promise<string[]> {
  const { items } = await readPages(
    { database: phone.databaseAdapter, objectStorage: phone.objectStorage, aliases: phone.mediaAliases },
    { limit: 50, grid: { tileSize: 120, devicePixelRatio: 3 }, cursor: null, wanted: 50, maxPages: 5 },
  );
  return items.map((item) => item.record.id);
}
