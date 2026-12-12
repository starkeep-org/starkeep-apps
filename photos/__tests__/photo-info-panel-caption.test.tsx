// @vitest-environment jsdom
/**
 * The info panel's caption box, and what it tells the member when a caption is
 * refused (PHOTOS-LIB-061).
 *
 * `fetch` stands in for Photos' server: the details route answers the photo,
 * and the captions route applies its own length rule and answers as the route
 * does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent } from "@testing-library/react";
import { MAX_CAPTION_LENGTH } from "@starkeep/photos-info";
import { PhotoInfoPanel } from "../src/photos-ui/components/viewer/photo-info-panel";
import type { AppImage } from "../src/photos-lib";

function appImage(): AppImage {
  return {
    id: "orig-1",
    mimeType: "image/jpeg",
    objectStorageKey: "common-data/image/aa/hash",
    sizeBytes: 100,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parentId: null,
    derivedKind: null,
    variants: {},
    thumbHash: null,
    width: 4000,
    height: 3000,
    exif: {
      capturedAt: null,
      cameraMake: null,
      cameraModel: null,
      fNumber: null,
      exposureTime: null,
      iso: null,
      lensModel: null,
      gpsLat: null,
      gpsLon: null,
      // Read already, so the panel does not fetch the file to read its header.
      present: false,
      orientation: null,
    },
    originalFilename: "photo.jpg",
    effectiveDateTaken: "2026-01-01T00:00:00.000Z",
    caption: null,
  };
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/photos/captions/") && init?.method === "PUT") {
        const { caption } = JSON.parse(String(init.body)) as { caption: string };
        if (caption.length > MAX_CAPTION_LENGTH) {
          return Response.json({ error: `caption must be ≤ ${MAX_CAPTION_LENGTH} chars` }, { status: 400 });
        }
        return Response.json({ ok: true });
      }
      if (path === "/api/photos/orig-1") return Response.json({ image: appImage() });
      return Response.json({}, { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the caption box", () => {
  // STA-213: the panel ignores the refusal, so the text shows under the photo
  // as if saved and is gone the next time the panel opens.
  it.fails("says a caption over 2,000 characters was not saved, and keeps the text (PHOTOS-LIB-061)", async () => {
    const onCaptionChange = vi.fn();
    render(<PhotoInfoPanel image={appImage()} visible onClose={() => {}} onCaptionChange={onCaptionChange} />);
    await settle();
    const box = screen.getByPlaceholderText("Add a caption…") as HTMLTextAreaElement;
    const long = "x".repeat(2_500);
    fireEvent.change(box, { target: { value: long } });
    await act(async () => {
      fireEvent.blur(box);
    });
    await settle();
    // The refusal reached the panel.
    const put = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT");
    expect(put).toBeDefined();
    // The viewer shows under the photo whatever the panel reports as saved.
    const shownUnderPhoto = onCaptionChange.mock.calls.map(([c]) => (c as string | null)?.length ?? null);
    expect(shownUnderPhoto, "lengths of the captions shown under the photo").not.toContain(2_500);
    expect(document.body.textContent).toMatch(/2,000 characters/);
    expect(document.body.textContent).toMatch(/not saved/i);
    expect(box.value).toBe(long);
  });
});
