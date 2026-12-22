/**
 * The device suite's own rules, without a device: it keeps the member's
 * password out of every log, and it drives an emulator alone.
 */
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseEmulator, withoutChromeFirstRun } from "../e2e-aws/emulator";
import { runFlow, withoutSecrets } from "../e2e-aws/maestro";

const PASSWORD = "Tier3-ab_\"C-123!a1";

describe("a device flow's logs", () => {
  let dir: string;
  let printed: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "device-suite-test-"));
    printed = "";
    vi.spyOn(process.stdout, "write").mockImplementation((text) => {
      printed += String(text);
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** A stand-in for Maestro that logs what it types, as Maestro does, and ends with `status`. */
  function maestro(status: number): string {
    const program = join(dir, "maestro.mjs");
    writeFileSync(
      program,
      `#!${process.execPath}
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const raw = process.argv.find((arg) => arg.startsWith("--debug-output=")).slice("--debug-output=".length);
const typed = process.env.MAESTRO_PASSWORD;
writeFileSync(${JSON.stringify(join(dir, "raw"))}, raw);
writeFileSync(join(raw, "maestro.log"), "Inputting text: " + typed + "\\n");
mkdirSync(join(raw, "arrival"));
writeFileSync(join(raw, "arrival", "commands.json"), JSON.stringify({ text: typed }));
writeFileSync(join(raw, "arrival", "step.png"), Buffer.from([0x89, 0x50, 0xff, 0x00, 0xc3, 0x28]));
process.stdout.write("Input text " + typed.slice(0, 6));
setTimeout(() => {
  process.stdout.write(typed.slice(6) + "\\nthe last line without an end " + typed);
  process.stderr.write("could not type " + typed + "\\n");
  process.exitCode = ${status};
}, 50);
`,
    );
    chmodSync(program, 0o700);
    return program;
  }

  const run = (status: number) =>
    runFlow({
      flow: "arrival.yaml",
      serial: "emulator-5554",
      variables: { MAESTRO_PASSWORD: PASSWORD },
      secrets: [PASSWORD],
      outputDir: join(dir, "logs"),
      timeoutMs: 20_000,
      program: maestro(status),
    });

  it.each([0, 1])("hold no password after a flow that exits %i, and keep everything else", async (status) => {
    const outcome = await run(status).then(
      () => "passed",
      (err: Error) => err.message,
    );

    if (status === 0) expect(outcome).toBe("passed");
    else expect(outcome).toContain(`exit 1. Its logs and screenshots are in ${join(dir, "logs")}`);
    const read = (path: string) => readFileSync(join(dir, "logs", path));
    expect(readdirSync(join(dir, "logs")).sort()).toEqual(["arrival", "maestro.log"]);
    expect(read("maestro.log").toString()).toBe("Inputting text: [password]\n");
    expect(read("arrival/commands.json").toString()).toBe('{"text":"[password]"}');
    expect([...read("arrival/step.png")]).toEqual([0x89, 0x50, 0xff, 0x00, 0xc3, 0x28]);
    expect(printed).toContain("Input text [password]\n");
    expect(printed).toContain("the last line without an end [password]\n");
    expect(printed).toContain("could not type [password]\n");
    expect(printed).not.toContain("C-123");
    // What Maestro wrote itself, password included, is gone.
    expect(existsSync(readFileSync(join(dir, "raw"), "utf8"))).toBe(false);
  });

  it("hold no password after a flow that hangs past its limit and ignores a request to end", async () => {
    const program = join(dir, "hanging.mjs");
    writeFileSync(
      program,
      `#!${process.execPath}
import { writeFileSync } from "node:fs";
import { join } from "node:path";
process.on("SIGTERM", () => undefined);
const raw = process.argv.find((arg) => arg.startsWith("--debug-output=")).slice("--debug-output=".length);
writeFileSync(${JSON.stringify(join(dir, "raw"))}, raw);
writeFileSync(join(raw, "maestro.log"), "Inputting text: " + process.env.MAESTRO_PASSWORD + "\\n");
// Ends by itself in the end, so a failing run of this test leaves no process.
setTimeout(() => undefined, 8_000);
`,
    );
    chmodSync(program, 0o700);
    const startedAt = Date.now();

    await expect(
      runFlow({
        flow: "arrival.yaml",
        serial: "emulator-5554",
        variables: { MAESTRO_PASSWORD: PASSWORD },
        secrets: [PASSWORD],
        outputDir: join(dir, "logs"),
        timeoutMs: 1_500,
        program,
      }),
    ).rejects.toThrow(/ran past its/);

    expect(Date.now() - startedAt).toBeLessThan(6_000);
    expect(readFileSync(join(dir, "logs", "maestro.log"), "utf8")).toBe("Inputting text: [password]\n");
    expect(existsSync(readFileSync(join(dir, "raw"), "utf8"))).toBe(false);
  }, 15_000);

  it("hide a password that a URL escapes", () => {
    expect(withoutSecrets(`p=${encodeURIComponent(PASSWORD)}`, [PASSWORD])).toBe("p=[password]");
    expect(withoutSecrets("p=Tier3-ab_%22C-123%21a1", [PASSWORD])).toBe("p=[password]");
  });
});

describe("the emulator the suite picks", () => {
  const devices = (...lines: string[]) => ["List of devices attached", ...lines, ""].join("\n");

  it("is the one that runs, and never a real phone", () => {
    expect(chooseEmulator(devices("0A1B2C3D\tdevice", "emulator-5554\tdevice"), undefined)).toBe("emulator-5554");
    expect(() => chooseEmulator(devices("0A1B2C3D\tdevice"), undefined)).toThrow(/No Android emulator runs/);
    expect(() => chooseEmulator(devices("0A1B2C3D\tdevice"), "0A1B2C3D")).toThrow(/runs on an emulator alone/);
    expect(() => chooseEmulator(devices("emulator-5554\toffline"), undefined)).toThrow(/No Android emulator runs/);
  });

  it("is the one ANDROID_SERIAL names when several run", () => {
    const two = devices("emulator-5554\tdevice", "emulator-5556\tdevice");
    expect(() => chooseEmulator(two, undefined)).toThrow(/ANDROID_SERIAL/);
    expect(chooseEmulator(two, "emulator-5556")).toBe("emulator-5556");
  });
});

describe("Chrome's settings on the emulator", () => {
  afterEach(() => vi.restoreAllMocks());

  /** An emulator's shell that keeps Chrome's flags file and the debug app. */
  function shell(start: { flags: string | null; debugApp: string | null }) {
    const state = { ...start };
    const adb = async (_shell: string, command = "") => {
      const write = /^echo '(.*)' > /.exec(command);
      const debug = /^am set-debug-app --persistent (.*)$/.exec(command);
      if (command.startsWith("cat ")) return state.flags === null ? "" : `${state.flags}\n`;
      if (command.startsWith("settings get")) return `${state.debugApp}\n`;
      if (write) state.flags = write[1]!;
      else if (command.startsWith("rm -f")) state.flags = null;
      else if (debug) state.debugApp = debug[1]!;
      else if (command === "am clear-debug-app") state.debugApp = null;
      return "";
    };
    return { state, adb };
  }

  it.each([
    { flags: null, debugApp: null },
    { flags: "_ --their-own-flag", debugApp: "com.example.theirs" },
  ])("skip the first-run screen during the flow, and go back to %o after a failure", async (before) => {
    const { state, adb } = shell(before);
    await expect(
      withoutChromeFirstRun(adb, async () => {
        expect(state).toEqual({ flags: "_ --disable-fre", debugApp: "com.android.chrome" });
        throw new Error("the flow failed");
      }),
    ).rejects.toThrow("the flow failed");
    expect(state).toEqual(before);
  });

  it("go back as far as they can when the emulator refuses a command, and keep the flow's error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { state, adb } = shell({ flags: null, debugApp: null });
    const refusing = async (shellWord: string, command = "") => {
      if (command.startsWith("rm -f")) throw new Error("adb refused");
      return adb(shellWord, command);
    };
    await expect(
      withoutChromeFirstRun(refusing, async () => {
        throw new Error("the flow failed");
      }),
    ).rejects.toThrow("the flow failed");
    expect(state.debugApp).toBe(null);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("adb refused"));
  });

  it("leave nothing behind when an earlier run crashed with them set", async () => {
    const { state, adb } = shell({ flags: "_ --disable-fre", debugApp: "com.android.chrome" });
    await withoutChromeFirstRun(adb, async () => undefined);
    expect(state).toEqual({ flags: null, debugApp: null });
  });
});
