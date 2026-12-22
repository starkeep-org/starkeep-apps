/** The Android emulator a device suite drives, over `adb`. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Runs one `adb` command on the chosen emulator and answers its output. */
export type Adb = (...args: string[]) => Promise<string>;

/**
 * The emulator to use, from the output of `adb devices`. The flow deletes
 * Photos' data on the device, so the suite never picks a real phone, not even
 * the one that `ANDROID_SERIAL` names.
 */
export function chooseEmulator(devices: string, wanted: string | undefined): string {
  const running = devices
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial?.startsWith("emulator-") && state === "device")
    .map(([serial]) => serial!);
  if (wanted) {
    if (running.includes(wanted)) return wanted;
    throw new Error(
      `ANDROID_SERIAL names ${wanted}, which is not a running Android emulator. ` +
        "The flow deletes Photos' data on the device, so the suite runs on an emulator alone.",
    );
  }
  if (running.length === 1) return running[0]!;
  throw new Error(
    running.length === 0
      ? "No Android emulator runs. Start one, by photos-mobile/maestro/README.md."
      : `Several emulators run (${running.join(", ")}). Name one in ANDROID_SERIAL.`,
  );
}

/** The emulator of this run, with Photos installed on it. */
export async function findEmulator(appId: string): Promise<{ serial: string; adb: Adb }> {
  const { stdout } = await run("adb", ["devices"]);
  const serial = chooseEmulator(stdout, process.env.ANDROID_SERIAL);
  const adb: Adb = async (...args) => (await run("adb", ["-s", serial, ...args], { timeout: 60_000 })).stdout;
  const installed = await adb("shell", `pm list packages ${appId}`);
  if (!installed.split("\n").some((line) => line.trim() === `package:${appId}`)) {
    throw new Error(`${serial} has no ${appId}. Install a build, by photos-mobile/maestro/README.md.`);
  }
  return { serial, adb };
}

const CHROME = "com.android.chrome";
const CHROME_FLAGS_FILE = "/data/local/tmp/chrome-command-line";
/** Chrome drops the first word, which stands for the program's name. */
const CHROME_FLAGS = "_ --disable-fre";

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * Run `work` while Chrome skips its first-run screen, which a fresh emulator
 * shows in front of the login page. Chrome reads the flags file only as the
 * device's debug app. Both settings go back to what they were.
 */
export async function withoutChromeFirstRun<T>(adb: Adb, work: () => Promise<T>): Promise<T> {
  // A run that crashed leaves this suite's own values, which count as none.
  const flags = (await adb("shell", `cat ${CHROME_FLAGS_FILE} 2>/dev/null || true`)).trimEnd();
  const flagsBefore = flags === CHROME_FLAGS ? "" : flags;
  const debugApp = (await adb("shell", "settings get global debug_app")).trim();
  const debugAppBefore = ["", "null", CHROME].includes(debugApp) ? null : debugApp;
  try {
    await adb("shell", `echo ${quoted(CHROME_FLAGS)} > ${CHROME_FLAGS_FILE}`);
    await adb("shell", `am set-debug-app --persistent ${CHROME}`);
    await adb("shell", `am force-stop ${CHROME}`);
    return await work();
  } finally {
    const undo = [
      flagsBefore ? `echo ${quoted(flagsBefore)} > ${CHROME_FLAGS_FILE}` : `rm -f ${CHROME_FLAGS_FILE}`,
      debugAppBefore ? `am set-debug-app --persistent ${debugAppBefore}` : "am clear-debug-app",
      `am force-stop ${CHROME}`,
    ];
    // Only a warning, because an emulator that went away would otherwise hide the flow's own error.
    for (const command of undo) {
      await adb("shell", command).catch((err: unknown) => console.warn(`Could not undo a Chrome setting: ${String(err)}`));
    }
  }
}
