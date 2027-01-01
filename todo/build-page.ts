import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

/** Builds the browser half into `outDir`, for an app that answers under `base`. */
export async function buildPage(outDir: string, base = "/"): Promise<void> {
  await build({
    configFile: false,
    logLevel: "warn",
    root: fileURLToPath(new URL(".", import.meta.url)),
    base,
    plugins: [react()],
    resolve: { tsconfigPaths: true },
    build: { outDir, assetsDir: "_immutable", target: "es2022", emptyOutDir: true },
  });
}
