import { fileURLToPath } from "node:url";
import { writeShellWorker } from "@starkeep/app-client/web";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import manifest from "./starkeep.manifest.json" with { type: "json" };

/** Builds the browser half into `outDir`, for an app that answers under `base`. */
export async function buildPage(outDir: string, base = "/", html = (built: string) => built): Promise<void> {
  await build({
    configFile: false,
    logLevel: "warn",
    root: fileURLToPath(new URL(".", import.meta.url)),
    base,
    plugins: [react(), { name: "html", transformIndexHtml: html }],
    worker: { format: "es" },
    resolve: { tsconfigPaths: true },
    build: { outDir, assetsDir: "_immutable", target: "es2022", emptyOutDir: true },
  });
  // The worker opens the page without a connection.
  const { staticAssetPaths } = manifest.infraRequirements.compute.handlers[0]!;
  await writeShellWorker({ assetsDir: outDir, manifest, shellPaths: ["/"], staticPaths: staticAssetPaths });
}
