/**
 * Keeps an exchange that was stopped from downloading further files.
 *
 * The sync engine looks at its signal between rounds (`sync` in
 * `@starkeep/sync-engine`), and one round downloads many previews. On a phone
 * that has just left Wi-Fi, the rest of the round would cost its member mobile
 * data. A file refused here stays owed, as after any failed download, and comes
 * with the next exchange that brings files.
 */

import type { ObjectStorageAdapter } from "@starkeep/storage-adapter";
import type { SyncOptions } from "@starkeep/sync-engine";

export interface DownloadStop {
  /** `storage`, which refuses a download that the stopped exchange asks for. */
  guard(storage: ObjectStorageAdapter): ObjectStorageAdapter;
  /** `exchange`, whose downloads end with `signal`. One at a time. */
  during<T>(signal: SyncOptions["signal"], exchange: () => Promise<T>): Promise<T>;
  /** `fetch`, which somebody waits for: no exchange's stop concerns the file under `key`. */
  wanted<T>(key: string, fetch: () => Promise<T>): Promise<T>;
}

export function createDownloadStop(): DownloadStop {
  let running: SyncOptions["signal"];
  const wantedKeys = new Set<string>();
  return {
    guard: (storage) =>
      Object.create(storage, {
        getStream: {
          value: async (...args: Parameters<ObjectStorageAdapter["getStream"]>) => {
            if (running?.aborted && !wantedKeys.has(args[0])) throw new Error("the exchange was stopped");
            return storage.getStream(...args);
          },
        },
      }) as ObjectStorageAdapter,
    async during(signal, exchange) {
      running = signal;
      try {
        return await exchange();
      } finally {
        running = undefined;
      }
    },
    async wanted(key, fetch) {
      wantedKeys.add(key);
      try {
        return await fetch();
      } finally {
        wantedKeys.delete(key);
      }
    },
  };
}
