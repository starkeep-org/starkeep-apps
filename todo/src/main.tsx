import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { openOfflineData, registerShellWorker, type OpenOfflineDataOptions } from "@starkeep/app-client/browser";
import workerUrl from "@starkeep/app-client/browser/worker?worker&url";
import manifest from "../starkeep.manifest.json";
import { App } from "./App";
import { watchNetworkSwitch } from "./try-hooks";
import "./app.css";

const basePath = import.meta.env.BASE_URL.replace(/\/+$/, "");

if (import.meta.env.VITE_TRY) watchNetworkSwitch();
void registerShellWorker({ basePath });
const data = await openOfflineData({
  // TypeScript widens the JSON file's column types to `string`.
  manifest: manifest as OpenOfflineDataOptions["manifest"],
  basePath,
  proxyPath: "api/local-data",
  workerUrl,
  // The try's notice broker listens on loopback without TLS.
  ...(import.meta.env.VITE_TRY ? { noticeBrokerUrl: "ws://{endpoint}/mqtt" } : {}),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App data={data} />
  </StrictMode>,
);
