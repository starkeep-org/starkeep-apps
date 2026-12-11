// @vitest-environment jsdom
/**
 * The Face recognition panel's two checkboxes, over the real vision routes.
 *
 * The browser's requests go to the status, config and People route handlers
 * themselves, with the face results in a throwaway state directory. A fake
 * data server stands for the computer's data server and holds the labels the
 * routes share with other apps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignUnclusteredFaces, renamePerson } from "@/vision/clustering";
import { writeVisionConfig } from "@/vision/config";
import { encodeEmbedding, normalize } from "@/vision/embeddings";
import { FACE_MODEL_ID, FACE_MODELS } from "@/vision/models";
import { modelsDir } from "@/vision/paths";
import { readPeople } from "@/vision/people";
import { writeFaceSidecar } from "@/vision/sidecars";
import { FACE_SIDECAR_VERSION } from "@/vision/types";

const dataServer = vi.hoisted(() => ({
  /** `recordId` → key → values, as the set-valued label write leaves them. */
  labels: new Map<string, Map<string, string[]>>(),
}));

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({
      appId: "photos",
      hmacSecret: "s",
      dataServerUrl: "http://data.test",
    }),
    signedFetch: async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path !== "/data/labels/values" || init?.method !== "POST") {
        return new Response("not found", { status: 404 });
      }
      const { labels } = JSON.parse(String(init.body)) as {
        labels: Array<{ recordId: string; key: string; values: string[] }>;
      };
      for (const { recordId, key, values } of labels) {
        const keys = dataServer.labels.get(recordId) ?? new Map<string, string[]>();
        keys.set(key, values);
        dataServer.labels.set(recordId, keys);
      }
      return Response.json({ ok: true });
    },
  };
});

import { GET as statusGet } from "../src/routes/vision/status";
import { PUT as configPut } from "../src/routes/vision/config";
import { GET as peopleGet, PUT as peoplePut } from "../src/routes/vision/people";
import { VisionPanel } from "../src/photos-ui/components/vision/vision-panel";

let root: string;
let previousDir: string | undefined;

/** One face per photo, `angle` radians around the first two axes of a 4-d space. */
function seed(recordId: string, angle: number): void {
  writeFaceSidecar(recordId, {
    v: FACE_SIDECAR_VERSION,
    model: FACE_MODEL_ID,
    processedAt: "2026-12-11T00:00:00.000Z",
    w: 640,
    h: 480,
    faces: [
      {
        bbox: [10, 20, 30, 40],
        score: 0.9,
        kps: [
          [1, 1],
          [2, 1],
          [1.5, 2],
          [1, 3],
          [2, 3],
        ],
        embedding: encodeEmbedding(
          normalize(new Float32Array([Math.cos(angle), Math.sin(angle), 0, 0])),
        ),
        personId: null,
      },
    ],
  });
}

/** Sparse files of the right size, so the status route reports the models installed. */
function installFakeModels(): void {
  mkdirSync(modelsDir(), { recursive: true });
  for (const model of FACE_MODELS) {
    const path = join(modelsDir(), model.fileName);
    writeFileSync(path, "");
    truncateSync(path, model.sizeBytes);
  }
}

/** "beach.jpg" and "party.jpg" scanned, one group of both, named "Alice". */
function scannedLibraryWithAlice(): void {
  seed("beach.jpg", 0);
  seed("party.jpg", 0.05);
  assignUnclusteredFaces(0.45);
  renamePerson(readPeople()[0]!.id, "Alice");
}

/**
 * A member's click. A browser ignores a click on a disabled control, but
 * jsdom still fires React's change handler for it, so a disabled box is left
 * alone here.
 */
function clickAsMember(element: HTMLInputElement): void {
  if (!element.disabled) fireEvent.click(element);
}

function checkbox(label: string): HTMLInputElement {
  const span = screen.getByText(label);
  return span.closest("label")!.querySelector("input")!;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "starkeep-vision-panel-"));
  previousDir = process.env.STARKEEP_DIR;
  process.env.STARKEEP_DIR = root;
  dataServer.labels.clear();
  installFakeModels();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      const request = (p: string) => new Request(`http://localhost${p}`, init);
      if (path.endsWith("/api/vision/status")) return statusGet();
      if (path.endsWith("/api/vision/config") && init?.method === "PUT") {
        return configPut(request("/api/vision/config"));
      }
      if (path.endsWith("/api/vision/people")) {
        return init?.method === "PUT" ? peoplePut(request("/api/vision/people")) : peopleGet();
      }
      return new Response("not found", { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (previousDir === undefined) delete process.env.STARKEEP_DIR;
  else process.env.STARKEEP_DIR = previousDir;
  rmSync(root, { recursive: true, force: true });
});

describe("turning off face detection", () => {
  // Expected to fail until STA-255 is fixed: unchecking the box only dims
  // "Scan now", and Photos asks nothing about the faces and names it keeps.
  it.fails(
    "asks whether to keep or delete the faces, groups and names found so far (PHOTOS-PEOPLE-052)",
    async () => {
      scannedLibraryWithAlice();
      writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
      // Keep, if Photos asks through the browser's own dialog.
      const confirm = vi.fn((_message?: string) => false);
      vi.stubGlobal("confirm", confirm);

      render(<VisionPanel onClose={() => {}} onOpenPeople={() => {}} />);
      const detect = await waitFor(() => {
        const box = checkbox("Detect faces in my photos");
        expect(box.checked).toBe(true);
        expect(box.disabled).toBe(false);
        return box;
      });
      clickAsMember(detect);
      await waitFor(() => expect(checkbox("Detect faces in my photos").disabled).toBe(false));

      const asks = [
        ...confirm.mock.calls.map(([message]) => String(message)).filter((m) => /delete/i.test(m)),
        ...screen
          .queryAllByRole("button")
          .map((button) => button.textContent ?? "")
          .filter((text) => /delete/i.test(text)),
      ];
      expect(asks, "Photos asks nothing about the faces and names it keeps").not.toEqual([]);
    },
  );
});

describe("turning off sharing after face detection", () => {
  // Expected to fail until STA-259 is fixed: the sharing checkbox stays
  // checked and dimmed once face detection is off, so the names stay shared.
  it.fails(
    "lets the member stop sharing names and face counts, and shows no error (PHOTOS-PEOPLE-064)",
    async () => {
      scannedLibraryWithAlice();
      // Shared while face detection was on, then face detection turned off
      // with the faces kept.
      writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
      await configPut(
        new Request("http://localhost/api/vision/config", {
          method: "PUT",
          body: JSON.stringify({ faces: { publishLabels: true } }),
        }),
      );
      expect(dataServer.labels.get("beach.jpg")?.get("faces")).toEqual(["Alice"]);
      await configPut(
        new Request("http://localhost/api/vision/config", {
          method: "PUT",
          body: JSON.stringify({ faces: { enabled: false } }),
        }),
      );

      render(<VisionPanel onClose={() => {}} onOpenPeople={() => {}} />);
      const share = await waitFor(() => {
        const box = checkbox("Share names and face counts with other apps");
        expect(box.checked).toBe(true);
        return box;
      });
      clickAsMember(share);

      await waitFor(
        () =>
          expect(
            checkbox("Share names and face counts with other apps").checked,
            `the checkbox reads checked (disabled: ${checkbox("Share names and face counts with other apps").disabled})`,
          ).toBe(false),
        { timeout: 2000 },
      );
      expect(screen.queryByText(/fail|error|could not/i)).toBeNull();
    },
  );
});
