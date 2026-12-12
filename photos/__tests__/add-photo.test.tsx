// @vitest-environment jsdom
/**
 * Adding a file with "Add Photo": what the file chooser offers, what the
 * library registers, and what the member reads when the add fails
 * (PHOTOS-IMPORT-004, PHOTOS-IMPORT-005).
 *
 * The shell renders whole. Only the library load and the albums list are
 * stubbed; the add goes through the real data client against a stubbed network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent } from "@testing-library/react";
import type { AppImage } from "../src/photos-lib";
import { currentRenditionPolicies } from "../src/photos-lib/rendition-policy";

const POLICIES = currentRenditionPolicies();

vi.mock("../src/lib/usePhotoFreshness", async () => {
  const { useEffect } = await import("react");
  return {
    usePhotoFreshness: (options: {
      onInitialLoad: (images: AppImage[]) => void;
      onPolicies?: (policies: typeof POLICIES) => void;
      onLoadingChange: (loading: boolean) => void;
    }) => {
      useEffect(() => {
        options.onPolicies?.(POLICIES);
        options.onInitialLoad([]);
        options.onLoadingChange(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return { kick: () => {} };
    },
  };
});

vi.mock("../src/lib/use-albums", () => ({
  useAlbums: () => ({
    albums: [],
    deletedIds: [],
    loading: false,
    error: null,
    links: { available: true, links: [] },
    reloadLinks: async () => {},
    linkOf: () => null,
    photoLinkOf: () => null,
    linkedAlbumIds: new Set<string>(),
    create: async () => undefined,
    rename: async () => {},
    setCover: async () => {},
    remove: async () => {},
    addMembers: async () => {},
    removeMembers: async () => {},
  }),
}));

const { PhotosAppInner } = await import("../app");
const { PhotoProvider, usePhotoContext, RenditionResolutionProvider } = await import("../src/photos-ui");
const { CoverImageProvider } = await import("../src/lib/CoverImage");

/** Every observed element counts as on screen at once. */
class OnScreenObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    queueMicrotask(() =>
      this.callback(
        [{ target, isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  disconnect(): void {}
  unobserve(): void {}
}

function Shell() {
  const { state } = usePhotoContext();
  return (
    <RenditionResolutionProvider policies={state.policies}>
      <CoverImageProvider>
        <PhotosAppInner />
      </CoverImageProvider>
    </RenditionResolutionProvider>
  );
}

async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  }
}

async function renderShell(): Promise<HTMLInputElement> {
  const { container } = render(
    <PhotoProvider>
      <Shell />
    </PhotoProvider>,
  );
  await settle();
  return container.querySelector('input[type="file"]') as HTMLInputElement;
}

/** Pick one file in the hidden chooser, as the browser hands it to the page. */
async function pick(input: HTMLInputElement, file: File): Promise<void> {
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
  await settle();
}

/** The registration bodies the data client posted. */
let registrations: Array<Record<string, unknown>> = [];
/** The status the storage upload answers with. */
let uploadStatus = 200;

beforeEach(() => {
  registrations = [];
  uploadStatus = 200;
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.includes("starkeep-runtime-config")) {
        return new Response(JSON.stringify({ lambdaConcurrency: 10 }));
      }
      if (path.includes("/files/presign")) {
        return new Response(JSON.stringify({ url: "https://storage.invalid/put" }));
      }
      if (path.startsWith("https://storage.invalid/")) {
        return new Response(null, {
          status: uploadStatus,
          statusText: uploadStatus === 200 ? "OK" : "Forbidden",
        });
      }
      if (path.endsWith("/data/records") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        registrations.push(body);
        return new Response(
          JSON.stringify({
            record: {
              id: `new-${registrations.length}`,
              type: body.type,
              mime_type: body.contentType,
              size_bytes: body.sizeBytes,
              created_at: "2026-12-11T09:00:00.000Z",
              updated_at: "2026-12-11T09:00:00.000Z",
              sync_status: "synced",
              content_hash: body.contentHash,
              object_storage_key: "shared/video/new",
              original_filename: body.fileName,
              parent_id: null,
            },
          }),
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("adding a file with Add Photo", () => {
  // Expected to fail until STA-195 is fixed: the chooser offers only JPEG, PNG,
  // GIF, WebP, HEIC, HEIF, AVIF and TIFF files, and a video let through by
  // "All files" registers as a JPEG photo.
  it.fails("offers videos, camera raw and BMP files, and adds a picked video as a video (PHOTOS-IMPORT-004)", async () => {
    const input = await renderShell();
    const offered = (input.accept ?? "").toLowerCase().split(",");
    for (const ext of [".jpg", ".png", ".heic", ".tiff", ".bmp", ".mov", ".mp4", ".dng", ".nef"]) {
      expect(offered, `the chooser offers ${ext}`).toContain(ext);
    }

    await pick(input, new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], "clip.mov", { type: "video/quicktime" }));
    expect(registrations).toHaveLength(1);
    expect(String(registrations[0]!.type)).toMatch(/^video\//);
  });

  // Expected to fail until STA-196 is fixed: the alert shows the failing
  // request's raw error text, "S3 PUT failed: 403 Forbidden".
  it.fails("says in plain words that the file could not be added and can be tried again (PHOTOS-IMPORT-005)", async () => {
    uploadStatus = 403;
    const input = await renderShell();
    await pick(input, new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "beach.jpg", { type: "image/jpeg" }));

    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).not.toMatch(/S3|PUT|403|Forbidden/);
    expect(alert).toContain("beach.jpg");
    expect(alert).toMatch(/try again/i);
    expect(registrations).toHaveLength(0);
    expect(screen.queryByAltText("beach.jpg")).toBeNull();
  });
});
