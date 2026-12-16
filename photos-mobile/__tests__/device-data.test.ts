/**
 * `scripts/device-data.sh` refuses every snapshot, restore and comparison
 * that its own checks cannot confirm (STA-399, R10 to R15). The script runs
 * against `fake-adb.sh`, which serves a temporary folder as Photos' data
 * folder on the device, so no emulator is needed.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, "../scripts/device-data.sh");
const FAKE_ADB = resolve(HERE, "fake-adb.sh");

/** Photos' data on the stand-in device: two files, and a cache the snapshot leaves out. */
const DATA = {
  "databases/photos.db": "0123456789",
  "files/settings.json": '{"a":1}',
  "cache/thumb.jpg": "cached bytes",
  "code_cache/x.bin": "code",
};

let root: string;
let device: string;
let state: string;
let bin: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "device-data-"));
  device = join(root, "device");
  state = join(root, "adb-state");
  bin = join(root, "bin");
  mkdirSync(state);
  mkdirSync(bin);
  chmodSync(FAKE_ADB, 0o755);
  symlinkSync(FAKE_ADB, join(bin, "adb"));
  fill(device, DATA);
  // Android keeps an app's data folder closed to others, and run-as checks it.
  chmodSync(device, 0o700);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function fill(folder: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

function run(args: string[], env: Record<string, string> = {}) {
  const { ANDROID_SERIAL: _serial, PHOTOS_PACKAGE: _package, ...inherited } = process.env;
  const result = spawnSync("bash", [SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      ...inherited,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_ADB_DATA: device,
      FAKE_ADB_STATE: state,
      SNAPSHOT_RETRY_DELAY: "0",
      ...env,
    },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function calls(): string[] {
  const log = join(state, "calls.log");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

function check(folder: string): Record<string, string> {
  const lines = readFileSync(join(folder, "check.txt"), "utf8").trim().split("\n");
  return Object.fromEntries(lines.map((line) => line.split("=") as [string, string]));
}

/** A snapshot of the stand-in device as it is now, with a passed check. */
function snapshot(name: string): string {
  const folder = join(root, name);
  const result = run(["snapshot", folder]);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return folder;
}

describe("a snapshot", () => {
  it("records the file count and the byte total of Photos' data, without its caches", () => {
    const folder = snapshot("snap");

    expect(check(folder)).toEqual({ files: "2", bytes: "17", passed: "yes" });
    expect(readFileSync(join(folder, "data/databases/photos.db"), "utf8")).toBe("0123456789");
    expect(existsSync(join(folder, "data/cache"))).toBe(false);
    expect(existsSync(join(folder, "data/code_cache"))).toBe(false);
  });

  it("passes with zero files when Photos holds no data yet", () => {
    rmSync(device, { recursive: true });
    mkdirSync(device, { mode: 0o700 });

    const folder = snapshot("empty");

    expect(check(folder)).toEqual({ files: "0", bytes: "0", passed: "yes" });
  });

  it("refuses while Photos runs on every check, and names the process", () => {
    const folder = join(root, "snap");

    const result = run(["snapshot", folder], { FAKE_ADB_PIDS: "4242", SNAPSHOT_RETRIES: "3" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("process 4242");
    expect(result.stderr).toContain("adb shell am force-stop app.starkeep.photos");
    expect(calls().filter((c) => c.includes("pidof"))).toHaveLength(3);
    expect(existsSync(folder)).toBe(false);
  });

  it("goes ahead when Photos stops within the retries", () => {
    const folder = join(root, "snap");

    const result = run(["snapshot", folder], { FAKE_ADB_PIDS: "4242 4242 -", SNAPSHOT_RETRIES: "5" });

    expect(result.status).toBe(0);
    expect(check(folder).passed).toBe("yes");
  });

  it("refuses when Photos started during the copy, and leaves no passed check", () => {
    const folder = join(root, "snap");

    const result = run(["snapshot", folder], { FAKE_ADB_PIDS: "- 4242" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("process 4242 during the copy");
    expect(check(folder).passed).toBe("no");
  });

  it("refuses when the device goes away before the check that Photos stayed stopped", () => {
    const folder = join(root, "snap");
    snapshot("probe");
    const callsPerSnapshot = calls().length;
    rmSync(join(state, "calls.log"));
    rmSync(join(state, "pidof.count"));

    // The last call of a snapshot asks whether Photos started during the copy.
    const result = run(["snapshot", folder], { FAKE_ADB_OFFLINE_FROM: String(callsPerSnapshot) });

    expect(calls().at(-1)).toContain("pidof");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("adb: device offline");
    expect(existsSync(join(folder, "check.txt")) && check(folder).passed === "yes").toBe(false);
  });

  it("refuses when the device goes away during the copy, and leaves no passed check", () => {
    const folder = join(root, "snap");
    snapshot("probe");
    const copyCall = calls().findIndex((c) => c.includes("tar -cf -")) + 1;
    rmSync(join(state, "calls.log"));
    rmSync(join(state, "pidof.count"));

    const result = run(["snapshot", folder], { FAKE_ADB_OFFLINE_FROM: String(copyCall) });

    expect(calls().at(-1)).toContain("tar -cf -");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("error: device offline");
    expect(existsSync(join(folder, "check.txt")) && check(folder).passed === "yes").toBe(false);
  });

  it("refuses a build that run-as cannot enter", () => {
    const result = run(["snapshot", join(root, "snap")], { FAKE_ADB_RELEASE: "1" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("install a debug build");
  });

  it("refuses a count that holds anything but file sizes", () => {
    const folder = join(root, "snap");

    const result = run(["snapshot", folder], {
      FAKE_ADB_EXEC_OUT_NOISE: "run-as: /data/user/0/app.starkeep.photos readable or writable by others: 40755",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("the count read an unexpected line: run-as:");
  });

  it("refuses a folder that exists already", () => {
    const folder = join(root, "snap");
    mkdirSync(folder);

    const result = run(["snapshot", folder]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("exists already");
    expect(calls()).toEqual([]);
  });

  it("refuses when the copy holds less than the device", () => {
    const folder = join(root, "snap");

    const result = run(["snapshot", folder], { FAKE_ADB_COPY_SKIP: "files/settings.json" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("the copy holds files=1 bytes=10, the device holds files=2 bytes=17");
    expect(check(folder).passed).toBe("no");
  });
});

describe("a restore", () => {
  it("writes the snapshot back over Photos' data, keeps the caches, and confirms the counts", () => {
    const folder = snapshot("snap");
    fill(device, { "databases/photos.db": "changed", "files/extra.txt": "new" });

    const result = run(["restore", folder]);

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("files=2 bytes=17");
    expect(readFileSync(join(device, "databases/photos.db"), "utf8")).toBe("0123456789");
    expect(existsSync(join(device, "files/extra.txt"))).toBe(false);
    expect(readFileSync(join(device, "cache/thumb.jpg"), "utf8")).toBe("cached bytes");
    expect(readFileSync(join(state, "force-stop.log"), "utf8").trim()).toBe("app.starkeep.photos");
  });

  it("leaves the app's data folder closed to others, so run-as still enters it", () => {
    const folder = snapshot("snap");

    expect(run(["restore", folder]).status).toBe(0);

    expect(statSync(device).mode & 0o077).toBe(0);
    expect(run(["snapshot", join(root, "again")]).status).toBe(0);
  });

  it("exits non-zero and prints both counts when the device lost a file", () => {
    const folder = snapshot("snap");

    const result = run(["restore", folder], { FAKE_ADB_DROP: "databases/photos.db" });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "the device holds files=1 bytes=7 after the restore, the snapshot holds files=2 bytes=17",
    );
  });

  it("refuses a snapshot without a passed check", () => {
    const folder = join(root, "snap");
    run(["snapshot", folder], { FAKE_ADB_PIDS: "- 4242" });
    const before = calls().length;

    const result = run(["restore", folder]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("holds no passed snapshot check");
    expect(calls()).toHaveLength(before);
  });
});

describe("a comparison", () => {
  it("reports no difference between two snapshots of the same data", () => {
    const first = snapshot("first");
    const second = snapshot("second");

    const result = run(["compare", first, second]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("the same files");
  });

  it("exits 1 and names the file that changed", () => {
    const first = snapshot("first");
    fill(device, { "files/settings.json": '{"a":2}' });
    const second = snapshot("second");

    const result = run(["compare", first, second]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("./files/settings.json");
    expect(result.stdout).not.toContain("photos.db");
  });

  it("refuses when either snapshot lacks a passed check", () => {
    const passed = snapshot("passed");
    const failed = join(root, "failed");
    run(["snapshot", failed], { FAKE_ADB_PIDS: "- 4242" });

    for (const pair of [
      [passed, failed],
      [failed, passed],
    ]) {
      const result = run(["compare", ...pair]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`${failed} holds no passed snapshot check`);
    }
  });
});

describe("the device and the package", () => {
  it("passes --device to every adb call as -s", () => {
    snapshot("unused");
    rmSync(join(state, "calls.log"));

    run(["--device", "emulator-5556", "snapshot", join(root, "snap")]);

    expect(calls().length).toBeGreaterThan(0);
    expect(calls().every((c) => c.startsWith("-s emulator-5556 "))).toBe(true);
  });

  it("takes the device from ANDROID_SERIAL", () => {
    run(["snapshot", join(root, "snap")], { ANDROID_SERIAL: "emulator-5558" });

    expect(calls().length).toBeGreaterThan(0);
    expect(calls().every((c) => c.startsWith("-s emulator-5558 "))).toBe(true);
  });

  it("uses the package that --package or PHOTOS_PACKAGE names", () => {
    const named = run(["--package", "app.example.photos", "snapshot", join(root, "a")], {
      FAKE_ADB_PACKAGE: "app.example.photos",
    });
    const fromEnv = run(["snapshot", join(root, "b")], {
      FAKE_ADB_PACKAGE: "app.example.photos",
      PHOTOS_PACKAGE: "app.example.photos",
    });

    expect(named.status).toBe(0);
    expect(fromEnv.status).toBe(0);
    expect(calls().some((c) => c.includes("run-as app.starkeep.photos"))).toBe(false);
  });

  it("prints the usage and exits non-zero without a folder", () => {
    const result = run(["snapshot"]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("device-data.sh [--package <id>] [--device <serial>] snapshot <folder>");
    expect(calls()).toEqual([]);
  });
});
