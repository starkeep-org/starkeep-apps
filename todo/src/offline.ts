/**
 * The page's copy of the projects. Starkeep keeps it in the browser, sends its changes
 * and brings the ones of other people, so Todo also works without a connection.
 */
import { openOfflineData, registerShellWorker, type OfflineManifest } from "@starkeep/app-client/browser";
import * as sharedData from "@starkeep/app-client/browser/shared-data";
import workerUrl from "@starkeep/app-client/browser/worker?worker&url";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { entriesFor, Refusal, type Entries } from "./entries";

const base = import.meta.env.BASE_URL.replace(/\/+$/, "");

export interface Copy {
  entries: Entries;
  me: string;
  /** How many entries have a change that the cloud does not have. */
  waiting: () => number;
  sync: () => Promise<unknown>;
}

const counts = new Set<() => void>();
const changes = new Set<() => void>();
let opened: Copy | null = null;

/** Calls back when the number of waiting changes differs. */
export function onCount(listener: () => void): () => void {
  counts.add(listener);
  return () => counts.delete(listener);
}
export const waiting = (): number | null => opened?.waiting() ?? null;

/** Calls back when a sync or another tab changed an entry, a right or a name. */
export function onEntries(listener: () => void): () => void {
  changes.add(listener);
  return () => changes.delete(listener);
}

/** The browser's copy, or null where the browser keeps none. The server then does the work. */
export const copy: Promise<Copy | null> = (async () => {
  void registerShellWorker({ basePath: base });
  const data = await openOfflineData({
    manifest: manifest as unknown as OfflineManifest,
    basePath: base,
    proxyPath: "api",
    workerUrl: new URL(workerUrl, location.href),
  });
  await data.ready;
  if (data.status === "online-only" || data.status === "storage-unavailable" || data.status === "signed-out") return null;
  const caller = { userToken: null, copy: data };
  const entries = entriesFor(sharedData, manifest.id, caller);
  const person = await sharedData.signedInPerson(manifest.id, caller);
  if (!person.ok || person.value === null) return null;
  data.onChange(() => counts.forEach((listener) => listener()));
  data.onEntries(() => changes.forEach((listener) => listener()));
  opened = { entries, me: person.value, waiting: () => data.pendingChanges(), sync: () => data.sync() };
  return opened;
})();

/** The first load of a new copy waits until the entries arrived. */
export async function whenFilled<T>(read: () => Promise<T>): Promise<T> {
  for (;;) {
    const arrived = new Promise<void>((resolve) => {
      const stop = onEntries(() => (stop(), resolve()));
    });
    try {
      return await read();
    } catch (err) {
      if (!(err instanceof Refusal && err.reason === "not-loaded")) throw err;
      await arrived;
    }
  }
}
