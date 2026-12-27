/**
 * Lets the try page (`try/serve.ts`) cut this device's network and add sample
 * tasks. Only the try's build includes the module.
 */
import type { OfflineData } from "@starkeep/app-client/browser";
import { addTask, dayFromNow } from "./tasks";

let online = true;

export function watchNetworkSwitch(): void {
  Object.defineProperty(navigator, "onLine", { get: () => online });
  window.addEventListener("message", (event) => {
    if (event.data?.kind !== "try-network") return;
    online = event.data.online;
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
  window.parent.postMessage({ kind: "try-hello" }, "*");
}

export function watchSamples(data: OfflineData, reload: () => void): void {
  window.addEventListener("message", (event) => {
    if (event.data?.kind !== "try-samples") return;
    void (async () => {
      await addTask(data, { title: "Book the train to Boston", status: "doing", due: dayFromNow(0) });
      await addTask(data, { title: "Send Kim the slides", due: dayFromNow(-1) });
      await addTask(data, { title: "Renew the library card", due: dayFromNow(1) });
      await addTask(data, { title: "Fix the bike light", notes: "The rear one. The battery is new." });
      await addTask(data, { title: "Plan Alex's birthday", due: dayFromNow(12) });
      await addTask(data, { title: "Water the plants", status: "done" });
      reload();
    })();
  });
}
