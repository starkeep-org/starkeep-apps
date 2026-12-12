/**
 * The oldest Android that Photos installs on: Android 12 (API 31), the owner's
 * decision of 2026-12-12 (STA-295).
 *
 * `expo prebuild` writes the app's minimum into `android/gradle.properties`,
 * and the app and every module read it there. The test runs the prebuild's own
 * plugins without writing a file, so it also fails when the plugin goes.
 */
import { expect, it } from "vitest";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getConfig } from "expo/config/index.js";
import { compileModsAsync } from "expo/config-plugins.js";

it("installs on Android 12 and later, and on nothing older", async () => {
  const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const { exp } = getConfig(projectRoot, { isModdedConfig: true });
  const { _internal } = await compileModsAsync(exp, { projectRoot, platforms: ["android"], introspect: true });
  const properties = _internal!.modResults.android.gradleProperties as { type: string; key?: string; value?: string }[];
  const minimum = properties.find((property) => property.key === "android.minSdkVersion")?.value;
  expect(Number(minimum)).toBe(31);
});
