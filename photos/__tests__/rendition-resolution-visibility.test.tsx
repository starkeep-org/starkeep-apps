// @vitest-environment jsdom
/**
 * The renditions cache's retry timer pauses while the tab is hidden, and asks
 * once when the tab shows again. The cache's own tests cover the pause; this
 * file covers the provider that tells the cache when the tab hides and shows.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  RenditionResolutionProvider,
  useRenditionResolutionCache,
} from "../src/photos-ui/context/rendition-resolution-context";
import type { RenditionResolutionCache } from "../src/lib/rendition-resolution-client";

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  cleanup();
  setVisibility("visible");
});

describe("the renditions provider", () => {
  it("tells the cache when the tab hides and when it shows again", () => {
    let cache: RenditionResolutionCache | null = null;
    function Probe() {
      cache = useRenditionResolutionCache();
      return null;
    }
    render(
      <RenditionResolutionProvider policies={null}>
        <Probe />
      </RenditionResolutionProvider>,
    );
    const setHidden = vi.spyOn(cache!, "setHidden");

    setVisibility("hidden");
    expect(setHidden).toHaveBeenLastCalledWith(true);
    setVisibility("visible");
    expect(setHidden).toHaveBeenLastCalledWith(false);
  });

  it("starts paused in a tab that opens hidden", () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    const setHidden = vi.fn();
    function Probe() {
      const cache = useRenditionResolutionCache();
      cache.setHidden = setHidden;
      return null;
    }
    render(
      <RenditionResolutionProvider policies={null}>
        <Probe />
      </RenditionResolutionProvider>,
    );
    expect(setHidden).toHaveBeenCalledWith(true);
  });
});
