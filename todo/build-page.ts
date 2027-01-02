import { readdirSync } from "node:fs";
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
  // Vite builds a page without SQLite as well, and such a page has no offline copy and reports nothing.
  if (!readdirSync(`${outDir}/_immutable`).some((file) => file.endsWith(".wasm"))) {
    throw new Error("The page has no SQLite for its offline copy. Is @sqlite.org/sqlite-wasm installed?");
  }
  // The worker opens the page without a connection.
  const { staticAssetPaths } = manifest.infraRequirements.compute.handlers[0]!;
  await writeShellWorker({ assetsDir: outDir, manifest, shellPaths: ["/"], staticPaths: staticAssetPaths });
}
