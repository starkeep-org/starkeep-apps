import { useCallback, useEffect, useState } from "react";
import type { AppImage } from "@/photos-lib/client";
import { displayForRenditionChoice, isVideoRecord } from "@/photos-lib/client";
import type { RenditionChoice } from "@/photos-lib/rendition-resolution";
import { canonicalMeasuredTarget, measuredPhysicalLongEdge } from "@/photos-lib/render-geometry";
import type { VideoDecision } from "@/lib/rendition-resolution-client";
import { useViewId } from "@/lib/library-view";
import { requestDerivation } from "@/lib/on-demand-derivation";
import { usePhotoUrls } from "../../context/photo-url-context";
import {
  useMeasuredResolution,
  useRecordFileState,
  useRenditionPolicy,
  useRenditionResolutionCache,
} from "../../context/rendition-resolution-context";
import { useInView } from "../../hooks/use-in-view";
import { useDevicePixelRatio } from "../../hooks/use-element-size";
import { useSteadySrc } from "../../hooks/use-steady-src";
import { useLongPress } from "../../hooks/use-long-press";
import { useSelection } from "../../context/selection-context";

/**
 * Below this, serving a record's own bytes into a tile is not worth a round
 * trip through derivation. Above it, a record with no renditions shows its
 * placeholder instead — downloading 40 MB to fill a list tile is the exact
 * cost the ladder exists to avoid, and doing it "just while derivation catches
 * up" is how a library becomes expensive on first load.
 */
const DIRECT_SERVE_MAX_BYTES = 512 * 1024;

/**
 * Decode a base64 ThumbHash into a data URL, once per hash.
 *
 * Decoded lazily and client-side: the hash rides the record (zero requests),
 * and turning it into pixels is cheap enough to do per tile but not free
 * enough to redo on every render.
 */
function usePlaceholderDataUrl(thumbHash: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!thumbHash) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { thumbHashToDataURL } = await import("thumbhash");
        const bytes = Uint8Array.from(atob(thumbHash), (c) => c.charCodeAt(0));
        if (!cancelled) setUrl(thumbHashToDataURL(bytes));
      } catch {
        // A placeholder that fails to decode is a plain tile, not an error.
        if (!cancelled) setUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [thumbHash]);
  return url;
}

/**
 * Fallback box for a tile rendered outside the justified layout — tests and any
 * caller that has not measured a row. The layout always passes real numbers.
 */
const FALLBACK_TILE_WIDTH = 180;
const FALLBACK_TILE_HEIGHT = 120;

interface PhotoThumbnailProps {
  image: AppImage;
  /**
   * Displayed box, in CSS pixels, as the row layout justified it. The box is
   * the photo's own shape at the row height, narrowed by the row's crop, so
   * `objectFit: cover` trims exactly that much off the sides and nothing off
   * the top or bottom.
   */
  width?: number;
  height?: number;
  onSelect: (id: string) => void;
}

export function PhotoThumbnail({
  image,
  width = FALLBACK_TILE_WIDTH,
  height = FALLBACK_TILE_HEIGHT,
  onSelect,
}: PhotoThumbnailProps) {
  const { getFullSizeSrc } = usePhotoUrls();
  // Only ask for bytes once the tile is near the viewport, so a large gallery
  // doesn't fan out into a request per photo on load.
  const [containerRef, inView] = useInView<HTMLDivElement>();
  const video = isVideoRecord(image);
  const kind = video ? "video" : "still";
  const policy = useRenditionPolicy(kind);
  const devicePixelRatio = useDevicePixelRatio();
  // The box is not measured, it is assigned: the row layout already decided
  // exactly how many CSS pixels this photo occupies, so reading the same
  // numbers back off the DOM would only add an observer per tile and a render
  // pass before any rendition could be asked for.
  const requiredLongEdge = inView
    ? measuredPhysicalLongEdge({
        source: image.width > 0 && image.height > 0 ? { width: image.width, height: image.height } : null,
        container: { width, height },
        orientation: image.exif.orientation,
        fit: "cover",
        devicePixelRatio,
      })
    : null;
  const target = policy ? canonicalMeasuredTarget(policy, requiredLongEdge) : null;
  const cache = useRenditionResolutionCache();
  const resolution = useMeasuredResolution(image.id, kind, requiredLongEdge, target);
  // Whether an answer has found a file this tile can show. A photo whose files
  // are all still on another device has none: it gets no blurred preview, and
  // the grid leaves it out until a file arrives (PHOTOS-SHARE-065).
  const fileState = useRecordFileState(image.id);
  const noFile = fileState === "none";

  // Ask in pixels: tile size × device pixel ratio, because a 180 px tile on a
  // 3× phone is a 540 px image. The tile size is the one the row layout
  // justified this photo to, so a taller row asks for larger renditions. The
  // server already resolved which rendition answers that; this is only the
  // lookup.
  //
  // The old behaviour was to render *only records labelled as thumbnails* and
  // show a placeholder for everything else — so a library was a grid of
  // placeholders until derivation caught up, and originals were unclickable.
  // The grid now lists originals and displays a rendition of each.
  //
  // Two answers, because a still and a video are asking different questions. A
  // still gets the ideal-and-fallback shape the app server resolved against the
  // ladder; a video's children include a poster and a transcode at the same long
  // edge, so it keeps the type-filtered resolution that can tell them apart.
  //
  // A tile with no published policy asks nothing and waits. The grid used
  // to fall back to a second, client-side sizing helper here, and the two paths
  // disagreed about device pixel ratio by construction: the helper capped the
  // multiplier at 1024 px and the measured path applies the real ratio, so the
  // same tile asked for two different rungs depending on which path ran.
  const display = !video && target && resolution?.decision
    ? displayForRenditionChoice(resolution.decision as RenditionChoice, target)
    : null;
  const poster = video ? (resolution?.decision as VideoDecision | undefined)?.poster : undefined;
  const resolved = display?.source ?? (poster?.url
    ? {
        url: poster.url,
        width: poster.width,
        height: poster.height,
        isBelowTarget: target ? Math.max(poster.width, poster.height) < target : false,
      }
    : null);

  // The tile has been told the rung it wants is missing, that it is derivable,
  // and how big it is — so this is a specific request rather than a guess from
  // an absence. Only for what is on screen, and only once per record per
  // session; the scheduler owns the rest, including the bound.
  // Never in a view: only the photo's owner makes its sizes.
  const viewId = useViewId();
  const pendingLongEdge = viewId === null && display?.awaitingBetter ? display.idealLongEdge : null;
  useEffect(() => {
    if (pendingLongEdge === null) return;
    requestDerivation(image.id, pendingLongEdge);
  }, [image.id, pendingLongEdge]);

  // Fall back to the record's own bytes only when it has no renditions at all
  // *and* is small enough that serving it directly is not absurd. A record
  // mid-derivation shows its placeholder rather than a full-size original —
  // downloading 40 MB to fill a list tile is the exact cost the ladder
  // exists to avoid.
  const fallbackSrc =
    resolved === null && inView && !noFile && image.sizeBytes <= DIRECT_SERVE_MAX_BYTES
      ? getFullSizeSrc(image.id)
      : null;

  const desiredSrc = resolved?.url ?? fallbackSrc;
  // The blurred preview stands in for a file that is loading, so it waits for
  // an answer that says a file exists.
  const placeholder = usePlaceholderDataUrl(fileState === "loadable" ? image.thumbHash : null);

  // **The picture stays through an upgrade.** The tile's one `<img>` moves to a
  // better rung's URL in place, after that URL has loaded off screen, so the
  // old picture shows until the new one replaces it. This used to hide the
  // `<img>` whenever its URL changed, which dropped the tile back to its
  // ThumbHash between two pictures. See `useSteadySrc`.
  const reportFailure = useCallback(
    (url: string) => {
      if (resolution) cache.reportLoadFailure(resolution.key, url);
    },
    [cache, resolution],
  );
  const { src, shown: imageShown, onLoad, onError } = useSteadySrc(desiredSrc, reportFailure);

  // The one state a user should be told about. Everything else that is missing
  // is missing *for now* and says nothing, because there is nothing to do about
  // it; this one is a photo in a format the node answering cannot read, which
  // is temporary and self-healing and looks exactly like a bug if left silent.
  const undecodable =
    !noFile && display?.state === "undecodable-here" && desiredSrc === null && !imageShown;

  // The spinner marks a tile that has drawn no image yet. Its bytes may be
  // loading, being derived, or still on the phone that took the photo; the
  // cache keeps asking in every case, so the spinner never claims progress
  // that is not being sought.
  const loading = !undecodable && !noFile && !imageShown && inView;

  // Selection. With a selection under way a click toggles the tile instead of
  // opening it; a long press starts one on touch, and the hover checkbox on a
  // mouse. Outside any selection provider the tile opens as it always did.
  const selection = useSelection();
  const selected = selection?.isSelected(image.id) ?? false;
  const [hovered, setHovered] = useState(false);
  const longPress = useLongPress(selection ? () => selection.pressAndHold(image.id) : null);
  const showCheckbox = selection !== null && (hovered || selection.selecting);

  return (
    <div
      ref={containerRef}
      data-testid="photo-tile"
      data-record-id={image.id}
      data-selected={selected || undefined}
      {...longPress.handlers}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onClick={(e) => {
        if (longPress.consumeClick()) return;
        if (selection?.selecting) selection.choose(image.id, e.shiftKey);
        else onSelect(image.id);
      }}
      // A held touch would otherwise raise the browser's own image menu.
      onContextMenu={(e) => {
        if (selection) e.preventDefault();
      }}
      style={{
        width,
        height,
        overflow: "hidden",
        cursor: "pointer",
        background: "#222",
        flexShrink: 0,
        // The play badge positions against the tile.
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        userSelect: "none",
        WebkitTouchCallout: "none",
        WebkitUserSelect: "none",
      }}
    >
      {undecodable ? (
        <UndisplayableTile />
      ) : !imageShown && placeholder ? (
        // Stage zero: the inline ThumbHash, decoded from the record with no
        // image request once an answer says a file can load. It stays under
        // the real image until that image has loaded.
        <img
          src={placeholder}
          alt=""
          aria-hidden
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : !imageShown ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "repeating-linear-gradient(45deg, #1a1a1a, #1a1a1a 4px, #222 4px, #222 8px)",
          }}
        />
      ) : null}
      {src && !undecodable ? (
        <img
          src={src}
          alt={image.originalFilename}
          loading="lazy"
          onLoad={onLoad}
          // A failed load stays hidden over the placeholder rather than
          // showing a broken icon. The cache drops the failed URL and asks
          // again, so the tile fills in once the bytes land.
          onError={onError}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            // Hidden rather than absent until its first picture loads, so the
            // placeholder underneath shows through instead of a half-decoded
            // image. Never hidden again after that.
            opacity: imageShown ? 1 : 0,
            // Let the browser apply EXIF orientation (the default; set
            // explicitly so a global reset can't leave a rotated image
            // sideways). Never also rotate via CSS transform — that would
            // double-apply the rotation. Normalized thumbnails carry no
            // orientation anyway, so this is a defensive no-op for them.
            imageOrientation: "from-image",
          }}
        />
      ) : null}
      {loading ? <LoadingSpinner /> : null}
      {video ? <PlayBadge tileShortEdge={Math.min(width, height)} /> : null}
      {image.owner ? <OwnerMark email={image.owner.email} /> : null}
      {selected ? <SelectedFrame /> : null}
      {showCheckbox ? (
        <SelectCheckbox
          checked={selected}
          label={image.originalFilename}
          onToggle={(extend) => selection!.choose(image.id, extend)}
        />
      ) : null}
    </div>
  );
}

/** The first letter of the address of the member whose photo this is. Own photos carry none. */
function OwnerMark({ email }: { email: string }) {
  return (
    <span
      role="img"
      aria-label={`Photo of ${email}`}
      title={email}
      data-testid="owner-mark"
      style={{
        position: "absolute",
        right: 6,
        bottom: 6,
        width: 20,
        height: 20,
        borderRadius: "50%",
        background: "rgba(0,0,0,0.6)",
        border: "1px solid rgba(255,255,255,0.7)",
        color: "#fff",
        fontSize: 11,
        fontWeight: 600,
        lineHeight: "18px",
        textAlign: "center",
        textTransform: "uppercase",
        boxSizing: "border-box",
        pointerEvents: "none",
      }}
    >
      {email.slice(0, 1)}
    </span>
  );
}

/** The ring a selected tile wears, inset so the row's gaps stay even. */
function SelectedFrame() {
  return (
    <div
      aria-hidden
      style={{
        position: "absolute",
        inset: 0,
        boxShadow: "inset 0 0 0 3px #4c9aff",
        background: "rgba(76,154,255,0.18)",
        pointerEvents: "none",
      }}
    />
  );
}

/**
 * The tile's checkbox, in the upper left corner: shown on hover with a mouse,
 * and on every tile while a selection is under way. Its own click never opens
 * the photo.
 */
function SelectCheckbox({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: (extend: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={`Select ${label}`}
      data-testid="tile-select"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
      style={{
        position: "absolute",
        top: 6,
        left: 6,
        width: 22,
        height: 22,
        borderRadius: "50%",
        border: "2px solid #fff",
        background: checked ? "#4c9aff" : "rgba(0,0,0,0.35)",
        color: "#fff",
        padding: 0,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 0 2px rgba(0,0,0,0.6)",
      }}
    >
      {checked ? (
        <svg viewBox="0 0 16 16" width={12} height={12} aria-hidden>
          <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      ) : null}
    </button>
  );
}

/**
 * The small spinner in a tile's upper right corner while its placeholder waits
 * for the real image.
 *
 * Animated with SVG's own `animateTransform`, because the app has no stylesheet
 * to hold a keyframe rule and a `<style>` element per tile would repeat one
 * for every photo in the grid. Inert to the pointer so a click still lands on
 * the tile.
 */
function LoadingSpinner() {
  return (
    <svg
      data-testid="tile-loading-spinner"
      aria-hidden
      viewBox="0 0 16 16"
      width={16}
      height={16}
      style={{
        position: "absolute",
        top: 6,
        right: 6,
        pointerEvents: "none",
        filter: "drop-shadow(0 0 2px rgba(0, 0, 0, 0.6))",
      }}
    >
      <circle cx="8" cy="8" r="6" fill="none" stroke="rgba(255, 255, 255, 0.3)" strokeWidth="2" />
      <path d="M8 2 A6 6 0 0 1 14 8" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
        <animateTransform
          attributeName="transform"
          type="rotate"
          from="0 8 8"
          to="360 8 8"
          dur="0.8s"
          repeatCount="indefinite"
        />
      </path>
    </svg>
  );
}

/**
 * The mark that says a tile is a video.
 *
 * A poster frame is a still, so without this a clip is indistinguishable from
 * a photo until it is opened. Drawn over every video tile, whatever the tile is
 * painting, since a ThumbHash or an empty tile is no more telling than a
 * poster. Scaled to the tile so a short row does not wear a badge sized for a
 * tall one, and inert to the pointer so a click still lands on the tile.
 */
function PlayBadge({ tileShortEdge }: { tileShortEdge: number }) {
  const size = Math.round(Math.min(56, Math.max(24, tileShortEdge * 0.3)));
  return (
    <svg
      data-testid="video-play-badge"
      aria-hidden
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        opacity: 0.7,
        pointerEvents: "none",
        // A white mark vanishes on a bright poster without some edge.
        filter: "drop-shadow(0 0 2px rgba(0, 0, 0, 0.6))",
      }}
    >
      {/* Shifted right so its centroid, not its bounding box, sits at the
          tile's centre. */}
      <path d="M13 4 L44 24 L13 44 Z" fill="#fff" />
    </svg>
  );
}

/**
 * What a record shows when the node that would derive its renditions cannot
 * read its format.
 *
 * Since the inline placeholder is itself derived, such a record has nothing to
 * paint at all — so without this it is an indefinitely grey tile, which is
 * indistinguishable from a broken app. The label and the explainer exist to say
 * the opposite of what the grey box says: the photo is intact, and this fixes
 * itself as soon as a node that can read the format sees it.
 */
function UndisplayableTile() {
  const [showExplainer, setShowExplainer] = useState(false);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        padding: 8,
        textAlign: "center",
        color: "#999",
        fontSize: 11,
        background: "#1a1a1a",
      }}
    >
      <span>Cannot be displayed</span>
      <button
        type="button"
        aria-label="Why can this photo not be displayed?"
        onClick={(e) => {
          e.stopPropagation();
          setShowExplainer(true);
        }}
        style={{
          background: "none",
          border: "1px solid #444",
          borderRadius: "50%",
          color: "#999",
          cursor: "pointer",
          width: 18,
          height: 18,
          lineHeight: "16px",
          padding: 0,
          fontSize: 11,
        }}
      >
        i
      </button>
      {showExplainer ? (
        <div
          role="dialog"
          aria-label="Why this photo cannot be displayed"
          onClick={(e) => {
            e.stopPropagation();
            setShowExplainer(false);
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 50,
            background: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <div
            style={{
              maxWidth: 380,
              background: "#181818",
              border: "1px solid #333",
              borderRadius: 8,
              padding: 20,
              color: "#ddd",
              fontSize: 13,
              lineHeight: 1.5,
              textAlign: "left",
            }}
          >
            <p style={{ marginTop: 0 }}>
              This photo is stored in a format this server cannot read, so the
              smaller sizes the grid needs have not been made yet.
            </p>
            <p>
              The photo itself is safe and unmodified. Opening Photos on the
              machine that holds it, or on the mobile app, will produce the
              missing sizes and fix this automatically.
            </p>
            <p style={{ marginBottom: 0, color: "#888" }}>Tap anywhere to close.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
