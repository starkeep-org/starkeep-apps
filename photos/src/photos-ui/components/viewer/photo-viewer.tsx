import { useCallback, useState, useEffect, useMemo } from "react";
import type { AppImage } from "@/photos-lib/client";
import { displayForRenditionChoice, isVideoRecord } from "@/photos-lib/client";
import type { RenditionChoice } from "@/photos-lib/rendition-resolution";
import type { Dimensions } from "@/photos-lib/render-geometry";
import { canonicalMeasuredTarget, measuredPhysicalLongEdge } from "@/photos-lib/render-geometry";
import type { VideoDecision } from "@/lib/rendition-resolution-client";
import { PhotoInfoPanel } from "./photo-info-panel";
import { VideoPlayer } from "./video-player";
import {
  useMeasuredResolution,
  useRenditionPolicy,
  useRenditionResolutionCache,
} from "../../context/rendition-resolution-context";
import { useDevicePixelRatio, useViewportSize } from "../../hooks/use-element-size";
import { useSteadySrc } from "../../hooks/use-steady-src";
import { useNarrowViewport } from "../../../lib/use-narrow-viewport";
import { FaceOverlay } from "../vision/face-overlay";
import type { ImageFaces } from "../../../lib/vision-client";
import { useViewId } from "../../../lib/library-view";
import { requestDerivation } from "../../../lib/on-demand-derivation";

// EXIF orientations 5–8 rotate the image by ±90°, so the *displayed* image
// swaps width and height relative to the stored (un-oriented) pixel
// dimensions. We use this to proportion the container to what's actually shown.
const ORIENTATION_SWAPS_AXES: Record<number, true> = { 5: true, 6: true, 7: true, 8: true };

/**
 * Vertical room the viewer's chrome takes out of the viewport.
 *
 * Read by both the stage's CSS and {@link stageBox}, so the layout and the
 * rendition request cannot disagree about how much room the photo gets. A wrong
 * value here lays the photo out wrong as well as sizing it wrong, which is why
 * correcting the constant is the fix rather than measuring around it.
 */
const CHROME_ALLOWANCE_PX = 120;

/** Stage width as a fraction of the viewport. A phone has no width to spare. */
const STAGE_WIDTH_FRACTION = { narrow: 1, wide: 0.9 };

/** Stage width before the record's dimensions are known. */
const UNKNOWN_RATIO_MAX_WIDTH_PX = 900;

/**
 * The box the photo will occupy, in CSS pixels.
 *
 * Computed rather than observed. Every input is known before layout runs — the
 * viewport, which stage width applies, and the photo's displayed aspect ratio —
 * so a `ResizeObserver` here would only report a number this already has, one
 * frame and one debounce later. The grid makes the same call for the same
 * reason: its tiles take an assigned box rather than reading one back off the
 * DOM.
 *
 * Mirrors the stage's CSS exactly. `width` is `min(stage, availableHeight ×
 * ratio)` and `aspect-ratio` supplies the height, so a photo is bounded by
 * whichever of the two dimensions runs out first.
 */
function stageBox(
  viewport: Dimensions,
  widthFraction: number,
  ratio: number | null,
): Dimensions | null {
  const availableHeight = viewport.height - CHROME_ALLOWANCE_PX;
  const availableWidth = viewport.width * widthFraction;
  if (availableHeight <= 0 || availableWidth <= 0) return null;
  if (ratio === null) {
    return { width: Math.min(availableWidth, UNKNOWN_RATIO_MAX_WIDTH_PX), height: availableHeight };
  }
  const width = Math.min(availableWidth, availableHeight * ratio);
  return { width, height: width / ratio };
}

interface PhotoViewerProps {
  image: AppImage;
  onClose: () => void;
  /**
   * Delete this photograph, or absent to offer no delete control at all.
   *
   * A prop rather than something this component does itself, because the viewer is
   * presentational: it owns the confirmation, the in-flight state and the refusal
   * message, and the caller owns the request and the library state it changes — the
   * same split `onClose` already has. A rejection's message is what the person is
   * shown, so the caller's error text is user-facing.
   */
  onDelete?: () => Promise<void>;
  /** Open the public-link dialog for this photo, or absent to offer no link control. */
  onShareLink?: () => void;
  /**
   * Show the photo before or after this one in the library's order, or absent at
   * that end of the list. Bound to the left and right arrow keys.
   *
   * Props for the same reason `onClose` is one: the caller owns the list and the
   * selection, and the viewer only reports which way the person asked to move.
   */
  onPrevious?: () => void;
  onNext?: () => void;
}

/**
 * Whether a key press belongs to the element that received it rather than to the
 * viewer. The caption editor needs its arrow keys to move the cursor, and a
 * focused video's native controls use them to seek.
 */
function keyBelongsToTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT", "VIDEO", "AUDIO"].includes(target.tagName);
}

/**
 * The photograph, as one `<img>` whose `src` moves up the ladder in place.
 *
 * See `useSteadySrc` for why one element is enough. A pulse skeleton fills the
 * box until the first picture draws; the element stays hidden until then, so a
 * URL that fails before anything drew never shows the browser's broken-image
 * glyph. No fade: the picture appears and sharpens between two frames.
 */
function SteadyPicture({
  desired,
  alt,
  onFailure,
  onClick,
}: {
  desired: string | null;
  alt: string | undefined;
  onFailure: (url: string) => void;
  onClick: () => void;
}) {
  const { src, shown, onLoad, onError } = useSteadySrc(desired, onFailure);
  return (
    <>
      {!shown && (
        <div
          aria-hidden
          data-testid="photo-skeleton"
          style={{
            position: "absolute",
            inset: 0,
            animation: "starkeep-skeleton-pulse 1.5s ease-in-out infinite",
          }}
        />
      )}
      {src && (
        <img
          src={src}
          alt={alt}
          onLoad={onLoad}
          onError={onError}
          onClick={onClick}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "contain",
            // Let the browser apply EXIF orientation (this is the default,
            // but set explicitly so a global reset can't turn it off and
            // leave rotated originals sideways). We deliberately do NOT
            // also rotate via CSS transform, which would double-apply.
            imageOrientation: "from-image",
            opacity: shown ? 1 : 0,
            cursor: "pointer",
          }}
        />
      )}
    </>
  );
}

export function PhotoViewer({ image, onClose, onDelete, onShareLink, onPrevious, onNext }: PhotoViewerProps) {
  const [infoVisible, setInfoVisible] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  useEffect(() => {
    setDeleting(false);
    setDeleteError(null);
  }, [image.id]);
  const isVideo = isVideoRecord(image);
  const kind = isVideo ? "video" : "still";
  const policy = useRenditionPolicy(kind);
  const devicePixelRatio = useDevicePixelRatio();
  const narrow = useNarrowViewport();
  const viewport = useViewportSize();
  // Side gutters are desktop framing. A phone has no width to spare, so the
  // photo gets the whole viewport and the target falls out of the larger box
  // rather than out of a 90% one.
  const widthFraction = narrow ? STAGE_WIDTH_FRACTION.narrow : STAGE_WIDTH_FRACTION.wide;
  const stageWidth = `${widthFraction * 100}vw`;
  // The photo is displayed with the browser's own EXIF rotation applied
  // (`image-orientation` defaults to `from-image`), so a rotated original shows
  // width and height swapped relative to its stored pixel dimensions. Both the
  // stage's shape and the rendition request follow the displayed dimensions.
  const swapAxes = image.exif.orientation ? ORIENTATION_SWAPS_AXES[image.exif.orientation] ?? false : false;
  const displayWidth = swapAxes ? image.height : image.width;
  const displayHeight = swapAxes ? image.width : image.height;
  const ratio = displayWidth > 0 && displayHeight > 0 ? displayWidth / displayHeight : null;
  const container = viewport ? stageBox(viewport, widthFraction, ratio) : null;
  const requiredLongEdge = container
    ? measuredPhysicalLongEdge({
        source: image.width > 0 && image.height > 0 ? { width: image.width, height: image.height } : null,
        container,
        orientation: image.exif.orientation,
        fit: "contain",
        devicePixelRatio,
      })
    : null;
  const viewportTarget = policy ? canonicalMeasuredTarget(policy, requiredLongEdge) : null;
  const cache = useRenditionResolutionCache();
  // Sent at once rather than in the cache's batching window: somebody is
  // looking at this viewer, waiting.
  const resolution = useMeasuredResolution(image.id, kind, requiredLongEdge, viewportTarget, {
    immediate: true,
  });

  // The rendition, not the original.
  //
  // This used to resolve to the record's own bytes, and the viewport-sized
  // rendition the list query asks for specifically for this moment was never
  // read by anything. Measured on a real library that was 7.1 MB against
  // 0.55 MB — thirteen times the bytes, held open thirteen times as long, on
  // exactly the stream whose abort used to kill the data server.
  //
  // A record whose ladder has not been derived shows the skeleton and asks for
  // the rung it needs, rather than falling back to the original's own bytes.
  // The viewer used to reach that fallback through a second, client-side
  // sizing path — the same duplicate the grid carried — and the fallback it
  // guarded was already unreachable whenever a policy is published, which is
  // always. On-demand derivation is what answers an underived record now.
  const rendition = !isVideo && viewportTarget && resolution?.decision
    ? displayForRenditionChoice(resolution.decision as RenditionChoice, viewportTarget)
    : null;
  // Never in a view: only the photo's owner makes its sizes.
  const viewId = useViewId();
  const pendingLongEdge = viewId === null && rendition?.awaitingBetter ? rendition.idealLongEdge : null;
  useEffect(() => {
    if (pendingLongEdge === null) return;
    requestDerivation(image.id, pendingLongEdge);
  }, [image.id, pendingLongEdge]);

  // When the decision's ideal and fallback are both absent, wait for the
  // requested rendition rather than silently downloading the original — a
  // measured 7.1 MB against 0.55 MB, held open thirteen times as long.
  const fullSizeSrc = rendition?.source?.url;
  useEffect(() => {
    console.log(
      `[photo-viewer] record=${image.id} target=${viewportTarget} ` +
        `source=${rendition?.source ? "rendition" : "pending"} ` +
        `ideal=${rendition?.idealLongEdge ?? "unknown"} state=${rendition?.state ?? "ready"}`,
    );
  }, [image.id, rendition?.idealLongEdge, rendition?.source, rendition?.state, viewportTarget]);

  // **What the viewer draws first: the largest picture this browser already
  // has for the record**, which is usually the grid tile's. Its bytes are in
  // the browser's cache, so it paints on open with no request; the rendition
  // above, sized for this viewport, replaces it when its resolution lands.
  // Read once per record — it is the opening picture, not a live answer.
  const seed = useMemo(
    () => (isVideo ? null : cache.largestKnownStill(image.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cache, image.id, isVideo],
  );
  const resolvedLongEdge = rendition?.source
    ? Math.max(rendition.source.width, rendition.source.height)
    : 0;
  // Never down: a resolution smaller than the opening picture leaves it alone.
  const desiredSrc =
    fullSizeSrc && (!seed || resolvedLongEdge >= seed.longEdge) ? fullSizeSrc : (seed?.url ?? null);
  const reportFailure = useCallback(
    (url: string) => {
      if (resolution) cache.reportLoadFailure(resolution.key, url);
      if (seed) cache.reportLoadFailure(seed.key, url);
    },
    [cache, resolution, seed],
  );

  // Dimensions come with the record now (the list is fetched with
  // ?include=metadata), so the placeholder box is proportioned from real
  // width/height rather than a fixed rectangle. Null only when metadata hasn't
  // been extracted/backfilled yet — then we fall back to a neutral box.
  // Proportion the placeholder/box to the image as the browser will *display*
  // The grid/sync-supplied `image` carries no enriched fields, so its caption is
  // always null here. The info panel resolves the assembled record and reports
  // the persisted caption (and later edits) up via onCaptionChange.
  const [caption, setCaption] = useState<string | null>(image.caption ?? null);

  useEffect(() => {
    setCaption(image.caption ?? null);
    // The same photo of two libraries has one id and two captions.
  }, [image.id, image.caption, viewId]);

  // Off by default — boxes over every photo would be a permanent overlay on a
  // photo viewer. `facesKnown` stays null until the overlay has actually asked,
  // so the toggle can say "no faces here" without claiming it before it knows.
  const [facesVisible, setFacesVisible] = useState(false);
  const [facesKnown, setFacesKnown] = useState<ImageFaces | null>(null);
  useEffect(() => {
    setFacesKnown(null);
    setFacesVisible(false);
  }, [image.id]);
  const onFacesLoaded = useCallback((result: ImageFaces) => setFacesKnown(result), []);
  // A toggle for an overlay that would have nothing to draw is a control that
  // does nothing, and on a phone it is the control that costs the close button
  // its place on the line. The overlay reports what it found for every record
  // it opens, so the button appears only once there is something to show.
  const hasFaces = Boolean(facesKnown?.processed && facesKnown.faces.length > 0);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (keyBelongsToTarget(e.target)) return;
      const move = e.key === "ArrowLeft" ? onPrevious : e.key === "ArrowRight" ? onNext : undefined;
      if (!move) return;
      e.preventDefault();
      move();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, onPrevious, onNext]);

  const toggleStyle = (active: boolean): React.CSSProperties => ({
    background: active ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.1)",
    border: "1px solid rgba(255,255,255,0.2)",
    color: "#fff",
    borderRadius: 4,
    padding: "6px 14px",
    cursor: "pointer",
    fontSize: 13,
    flexShrink: 0,
  });
  /**
   * Confirm, then hand the delete to the caller.
   *
   * Confirmed because it is the one control here that takes something away, and the
   * person is told what they get back: the item goes to Drive's Trash and can be
   * restored whole for as long as the library keeps deleted items.
   *
   * The viewer stays open until the caller's promise settles, and shows a refusal
   * inline. The plan called for an optimistic removal with a restore on failure;
   * that trades one round trip to this machine for a failure the person would have
   * to be told about somewhere the viewer no longer is, which is the worse half of
   * the bargain.
   */
  const deletePhoto = useCallback(async () => {
    if (!onDelete) return;
    if (
      !window.confirm(
        `Delete ${image.originalFilename ?? "this photo"}?\n\n` +
          "It moves to Drive's Trash, where you can restore it for as long as your " +
          "library keeps deleted items.",
      )
    ) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  }, [image.originalFilename, onDelete]);

  const toggles = (
    <>
      <button onClick={() => setInfoVisible(!infoVisible)} style={toggleStyle(infoVisible)}>
        Info
      </button>
      {onShareLink && (
        <button onClick={onShareLink} title="Make a public link to this photo" style={toggleStyle(false)}>
          Share link…
        </button>
      )}
      {onDelete && (
        <button
          onClick={() => void deletePhoto()}
          disabled={deleting}
          title="Delete this photo"
          style={{ ...toggleStyle(false), opacity: deleting ? 0.6 : 1 }}
        >
          {deleting ? "Deleting…" : "Delete"}
        </button>
      )}
      {hasFaces && (
        <button
          onClick={() => setFacesVisible((v) => !v)}
          title="Show detected faces"
          style={toggleStyle(facesVisible)}
        >
          Faces{facesVisible ? ` (${facesKnown!.faces.length})` : ""}
        </button>
      )}
    </>
  );

  return (
    <div
      data-testid="photo-viewer"
      data-record-id={image.id}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,1)",
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* The close button never leaves the first line. A phone-width header has
          no room for the filename and both toggles beside it, and the control
          that got pushed off the edge was the only way out of the viewer, so
          the toggles wrap to a line of their own instead. */}
      <div style={{ display: "flex", flexDirection: "column", gap: narrow ? 8 : 0, padding: "12px 16px", flexShrink: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <span
              style={{
                color: "#aaa",
                fontSize: 14,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {image.originalFilename}
            </span>
            {!narrow && toggles}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{ background: "none", border: "none", color: "#fff", fontSize: 24, cursor: "pointer", lineHeight: 1, padding: "0 4px", flexShrink: 0 }}
          >
            ×
          </button>
        </div>
        {image.owner ? (
          <div style={{ color: "#aaa", fontSize: 13, overflowWrap: "anywhere" }}>{image.owner.email}</div>
        ) : null}
        {narrow && <div style={{ display: "flex", alignItems: "center", gap: 12 }}>{toggles}</div>}
        {deleteError && (
          <div role="alert" style={{ color: "#f0a8b0", fontSize: 13 }}>
            {deleteError}
          </div>
        )}
      </div>

      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" }}>
        {/* One box holds both the skeleton and the image, sharing the exact same
            footprint so the photo never renders smaller than its loader. When
            dimensions are known the box is proportioned to the real aspect
            ratio; when they're not (metadata pending) the box keeps a fixed
            height and the image letterboxes into it. */}
        <div
          style={{
            position: "relative",
            ...(ratio
              ? {
                  width: `min(${stageWidth}, calc((100vh - ${CHROME_ALLOWANCE_PX}px) * ${ratio}))`,
                  aspectRatio: ratio,
                  maxWidth: stageWidth,
                  maxHeight: `calc(100vh - ${CHROME_ALLOWANCE_PX}px)`,
                }
              : {
                  width: `min(${stageWidth}, ${UNKNOWN_RATIO_MAX_WIDTH_PX}px)`,
                  height: `calc(100vh - ${CHROME_ALLOWANCE_PX}px)`,
                }),
            overflow: "hidden",
          }}
        >
          {isVideo && viewportTarget && (
            <VideoPlayer
              image={image}
              targetLongEdge={viewportTarget}
              decision={resolution?.decision as VideoDecision | undefined}
              onToggleInfo={() => setInfoVisible((v) => !v)}
            />
          )}
          {/* Keyed on the record, so the arrow keys start a new picture in its
              own box rather than moving the last photograph's <img> to a new
              URL, which would draw the old photograph until the new one loads. */}
          {!isVideo && (
            <SteadyPicture
              key={image.id}
              desired={desiredSrc}
              alt={image.originalFilename}
              onFailure={reportFailure}
              onClick={() => setInfoVisible((v) => !v)}
            />
          )}
          {/* Inside the same box the <img> fills, so bbox percentages land on
              the right pixels without measuring the rendered image. */}
          {viewId === null && <FaceOverlay recordId={image.id} visible={facesVisible} onLoaded={onFacesLoaded} />}
        </div>
        <style>{`@keyframes starkeep-skeleton-pulse { 0%, 100% { background-color: rgba(255, 255, 255, 0.07); } 50% { background-color: rgba(255, 255, 255, 0.16); } }`}</style>

        {caption && (
          <div style={{ color: "#ddd", fontSize: 14, marginTop: 16, maxWidth: stageWidth, textAlign: "center", padding: "0 16px" }}>
            {caption}
          </div>
        )}

        <PhotoInfoPanel
          image={image}
          visible={infoVisible}
          onClose={() => setInfoVisible(false)}
          onCaptionChange={setCaption}
        />
      </div>
    </div>
  );
}
