// @vitest-environment jsdom
/**
 * The video player, given a source the browser may not decode.
 *
 * On a desktop that holds the original, the original is the playback source
 * until a transcode exists. Pixel clips are HEVC, which some browsers cannot
 * decode; the element then fires `error`, and the clip must read as "not ready
 * here" — the poster and a note that says why — rather than as a dead player
 * (PHOTOS-IMPORT-041). In cloud Photos, the note says what makes the video
 * playable there (PHOTOS-IMPORT-043).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { VideoPlayer } from "../src/photos-ui/components/viewer/video-player";
import type { AppImage } from "../src/photos-lib";

const image = { id: "video-1", originalFilename: "PXL_1.mp4" } as unknown as AppImage;
const entry = (id: string, url: string) => ({ id, url, width: 1920, height: 1080, type: "video/mp4" });

afterEach(cleanup);

describe("VideoPlayer", () => {
  it("plays the resolved source", () => {
    render(
      <VideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ playback: entry("orig", "http://local/orig.mp4") }}
        onToggleInfo={vi.fn()}
      />,
    );
    expect(screen.getByTestId("video-player").getAttribute("src")).toBe("http://local/orig.mp4");
  });

  // Expected to fail until STA-203 is fixed: the viewer says "Video data is
  // syncing…", although the original sits on this computer and nothing syncs.
  it.fails("says the video plays once Photos has made a copy this browser can play, then plays the copy (PHOTOS-IMPORT-041)", () => {
    const poster = { ...entry("poster", "http://local/poster.jpg"), type: "image/jpeg" };
    const { rerender } = render(
      <VideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ playback: entry("orig", "http://local/orig.mp4"), poster }}
        onToggleInfo={vi.fn()}
      />,
    );
    fireEvent.error(screen.getByTestId("video-player"));
    expect(screen.queryByTestId("video-player")).toBeNull();
    expect(screen.getByRole("img").getAttribute("src")).toBe("http://local/poster.jpg");
    const note = screen.getByTestId("video-not-ready").textContent ?? "";
    expect(note).toMatch(/copy this browser can play/i);
    expect(note).not.toMatch(/syncing/i);

    // The copy arrives while the viewer stays open.
    rerender(
      <VideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ playback: entry("t", "http://local/video-720p.webm"), poster }}
        onToggleInfo={vi.fn()}
      />,
    );
    expect(screen.getByTestId("video-player").getAttribute("src")).toBe("http://local/video-720p.webm");
  });

  it("tries a new source after one failed", () => {
    const { rerender } = render(
      <VideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ playback: entry("orig", "http://local/orig.mp4") }}
        onToggleInfo={vi.fn()}
      />,
    );
    fireEvent.error(screen.getByTestId("video-player"));
    rerender(
      <VideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ playback: entry("t", "http://local/video-720p.webm") }}
        onToggleInfo={vi.fn()}
      />,
    );
    expect(screen.getByTestId("video-player").getAttribute("src")).toBe("http://local/video-720p.webm");
  });
});

describe("VideoPlayer in cloud Photos", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  // Expected to fail until STA-204 is fixed: the viewer says "Video data is
  // syncing…" with no end.
  it.fails("says a phone video becomes playable once Photos runs on one of the member's computers (PHOTOS-IMPORT-043)", async () => {
    vi.resetModules();
    vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
    const { VideoPlayer: CloudVideoPlayer } = await import("../src/photos-ui/components/viewer/video-player");
    // The cloud never plays an original, and no computer has made a copy.
    render(
      <CloudVideoPlayer
        image={image}
        targetLongEdge={1280}
        decision={{ poster: { ...entry("poster", "https://cloud/poster.jpg"), type: "image/jpeg" } }}
        onToggleInfo={vi.fn()}
      />,
    );
    const note = screen.getByTestId("video-not-ready").textContent ?? "";
    expect(note).toMatch(/once Photos runs on (one of )?your computers?/i);
  });
});
