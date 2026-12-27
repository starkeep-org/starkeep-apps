/**
 * Builds `dist.zip` for a cloud install, at `STARKEEP_BUNDLE_OUT`. The bundle
 * holds every dependency, because the Lambda runtime provides none.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { buildPage } from "./build-page";

const base = process.env["STARKEEP_APP_BASE_PATH"];
const out = process.env["STARKEEP_BUNDLE_OUT"];
if (!base || !out) throw new Error("The cloud install sets STARKEEP_APP_BASE_PATH and STARKEEP_BUNDLE_OUT");

const root = fileURLToPath(new URL(".", import.meta.url));
const staging = resolve(root, "dist/cloud");
rmSync(staging, { recursive: true, force: true });
await buildPage(resolve(staging, "assets"), `${base}/`);
await esbuild({
  entryPoints: [resolve(root, "src/server/cloud.ts")],
  outfile: resolve(staging, "cloud.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Some dependencies are CommonJS and expect `require`.
  banner: { js: "import { createRequire as __cr } from 'node:module';\nconst require = __cr(import.meta.url);" },
});
mkdirSync(dirname(out), { recursive: true });
rmSync(out, { force: true });
execFileSync("zip", ["-rq", out, "cloud.mjs", "assets"], { cwd: staging, stdio: "inherit" });
console.log(`Built ${out}`);
