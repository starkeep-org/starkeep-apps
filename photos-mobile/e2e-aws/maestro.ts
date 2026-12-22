/**
 * Running one Maestro flow without leaving the member's password in a log.
 *
 * Maestro writes every value it types into its own logs: into `maestro.log`,
 * into `commands.json`, and into the screen of a failed step. A step's `label`
 * keeps the value out of the console output alone. So Maestro writes to a
 * temporary folder that only this user can read, the run keeps a copy without
 * the secrets, and the temporary folder goes.
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const HIDDEN = "[password]";

/** `text` with every secret replaced, also where JSON or a URL escapes it. */
export function withoutSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    const forms = new Set([
      secret,
      JSON.stringify(secret).slice(1, -1),
      encodeURIComponent(secret),
      encodeURIComponent(secret).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    ]);
    for (const form of forms) if (form) out = out.replaceAll(form, HIDDEN);
  }
  return out;
}

/** Copy `from` to `to` without the secrets. Every byte that belongs to no secret stays as it was. */
export function copyWithoutSecrets(from: string, to: string, secrets: readonly string[]): void {
  mkdirSync(to, { recursive: true });
  // `latin1` maps each byte to one character and back, so a screenshot survives.
  const asBytes = secrets.map((secret) => Buffer.from(secret, "utf8").toString("latin1"));
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyWithoutSecrets(source, target, secrets);
    else if (entry.isFile()) {
      writeFileSync(target, withoutSecrets(readFileSync(source, "latin1"), asBytes), "latin1");
    }
  }
}

export interface FlowRun {
  /** The flow's file. */
  readonly flow: string;
  /** The device, as `adb devices` names it. */
  readonly serial: string;
  /**
   * What the flow reads as `${NAME}`. Every name starts with `MAESTRO_`, so
   * Maestro takes it from the environment and no command line shows it.
   */
  readonly variables: Readonly<Record<`MAESTRO_${string}`, string>>;
  readonly secrets: readonly string[];
  /** Where Maestro's logs and screenshots go, without the secrets. */
  readonly outputDir: string;
  readonly timeoutMs: number;
  /** The program to run. The unit test names a stand-in. */
  readonly program?: string;
}

/** Run a flow, print Maestro's output without the secrets, and throw unless the flow passed. */
export async function runFlow(run: FlowRun): Promise<void> {
  const startedAt = Date.now();
  const raw = mkdtempSync(join(tmpdir(), "photos-device-flow-"));
  try {
    const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        const child = spawn(
          run.program ?? "maestro",
          // Without --debug-output, Maestro keeps a second log under ~/.maestro.
          ["test", "--no-ansi", `--device=${run.serial}`, `--debug-output=${raw}`, "--flatten-debug-output", run.flow],
          {
            env: { ...process.env, ...run.variables, MAESTRO_CLI_NO_ANALYTICS: "1" },
            stdio: ["ignore", "pipe", "pipe"],
            timeout: run.timeoutMs,
            // A hung Maestro can ignore a request to end, and would keep the password with it.
            killSignal: "SIGKILL",
          },
        );
        // By lines, because a chunk can end in the middle of a secret.
        for (const stream of [child.stdout, child.stderr]) {
          createInterface({ input: stream }).on("line", (line) => {
            process.stdout.write(`${withoutSecrets(line, run.secrets)}\n`);
          });
        }
        child.on("error", reject);
        child.on("close", (code, signal) => resolve({ code, signal }));
      },
    );
    if (code !== 0) {
      const late = Date.now() - startedAt >= run.timeoutMs;
      const how = late ? `ran past its ${run.timeoutMs / 60_000} minutes` : `ended with ${signal ?? `exit ${code}`}`;
      throw new Error(`The device flow failed: Maestro ${how}. Its logs and screenshots are in ${run.outputDir}.`);
    }
  } finally {
    try {
      copyWithoutSecrets(raw, run.outputDir, run.secrets);
    } finally {
      rmSync(raw, { recursive: true, force: true });
    }
  }
}
