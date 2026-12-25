import { useEffect, useState } from "react";
import type { AppImage } from "@/photos-lib/client";
import { withBasePath } from "@/lib/base-path";
import { fetchWithSession } from "@/lib/data-client";
import { backfillImageMetadata, readViewedCaption } from "@/lib/data-server-client";
import { useViewId } from "@/lib/library-view";
import { photoInfoRows } from "@starkeep/photos-info";

interface InfoRowProps {
  label: string;
  value: string | number;
}

function InfoRow({ label, value }: InfoRowProps) {
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
      <span style={{ color: "#888", fontSize: 12, minWidth: 100, flexShrink: 0 }}>{label}</span>
      <span style={{ color: "#ddd", fontSize: 12 }}>{String(value)}</span>
    </div>
  );
}

interface PhotoInfoPanelProps {
  image: AppImage;
  visible: boolean;
  onClose: () => void;
  /** Fires with the persisted caption on load and after each save, so callers
   *  (e.g. the viewer's below-image caption) can stay in sync with edits. */
  onCaptionChange?: (caption: string | null) => void;
}

export function PhotoInfoPanel({ image, visible, onClose, onCaptionChange }: PhotoInfoPanelProps) {
  const viewId = useViewId();
  const [caption, setCaption] = useState<string>("");
  const [savedCaption, setSavedCaption] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  // The image passed in from the list carries no dimensions/EXIF (that metadata
  // isn't loaded for the whole grid). Fetch the fully-assembled record — record
  // + shared image metadata + enriched fields — when the panel opens, and
  // render from it once it arrives, falling back to the sparse prop meanwhile.
  const [details, setDetails] = useState<AppImage | null>(null);
  const [detailsLoaded, setDetailsLoaded] = useState<boolean>(false);

  function fetchDetails(id: string): Promise<AppImage | null> {
    // The list of a view carries everything but the caption, and a view opens no other read.
    if (viewId !== null) return readViewedCaption(viewId, id).then((text) => ({ ...image, caption: text }));
    return fetchWithSession(withBasePath(`/api/photos/${encodeURIComponent(id)}`))
      .then((r) => (r.ok ? r.json() : { image: null }))
      .then((data: { image: AppImage | null }) => data.image);
  }

  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setDetailsLoaded(false);
    setLoading(true);
    // A read that fails must not leave the caption of the photo before.
    setCaption("");
    setSavedCaption("");
    fetchDetails(image.id)
      .then((img) => {
        if (cancelled) return;
        if (img) {
          setDetails(img);
          // The assembled record already carries the enriched caption, so seed
          // the editor from it rather than making a second round trip.
          const existing = img.caption ?? "";
          setCaption(existing);
          setSavedCaption(existing);
          onCaptionChange?.(img.caption ?? null);
        }
        setLoading(false);
        setDetailsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
          setDetailsLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
    // The same photo of two libraries has one id and two captions.
  }, [image.id, viewId]);

  // If nobody has read this file's header, read it now, persist it in the
  // background, and re-load so the panel reflects the stored dimensions + EXIF.
  // Runs in parallel with the open above.
  //
  // The gate is `exif.present`, not the dimensions. Dimensions were the wrong
  // proxy: photos-mobile writes width and height at import and reads two EXIF
  // tags, so every phone-imported record looked repaired and never was — no
  // record in the library carried a camera make or model. See
  // `investigation-photos-exif-extraction-2026-09-10.md`.
  //
  // False is a real answer and stops here, which is what keeps opening a
  // screenshot from fetching its bytes on every view.
  //
  // **Stills only, and the video case is not symmetric.** `exif_present` is a
  // column of the image metadata table and not of the video one, so a clip
  // reads `present: null` on every open, forever — the one state this gate
  // treats as "go and look". Left ungated, opening a video downloaded the whole
  // clip to run `createImageBitmap` and `exifr` over bytes holding neither, then
  // posted `typeId: "image"` against a video record and took a 500. A clip's
  // container facts come from ffprobe during derivation (`video/probe.ts`), so
  // "has anyone read this header" is not a question this panel asks about one.
  const detailed = details ?? image;
  const exifRead = viewId !== null || !detailed.mimeType.startsWith("image/") || detailed.exif.present != null;
  useEffect(() => {
    if (!detailsLoaded || exifRead) return;
    let cancelled = false;
    backfillImageMetadata(image.id, detailed.mimeType)
      .then((wrote) => (wrote && !cancelled ? fetchDetails(image.id) : null))
      .then((img) => {
        if (!cancelled && img) setDetails(img);
      })
      .catch(() => {
        /* best-effort: leave the panel as-is if extraction/write fails */
      });
    return () => {
      cancelled = true;
    };
    // details is intentionally excluded: this should fire once per record, keyed
    // on the resolved-but-unread state, not on every details update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.id, detailsLoaded, exifRead]);

  async function saveCaption(): Promise<void> {
    if (caption === savedCaption) return;
    await fetchWithSession(withBasePath(`/api/photos/captions/${encodeURIComponent(image.id)}`), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
    setSavedCaption(caption);
    onCaptionChange?.(caption === "" ? null : caption);
  }

  // Prefer the fully-assembled record once loaded; the prop is a sparse
  // placeholder whose dimensions/EXIF are zeroed out.
  const info = details ?? image;

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        width: 280,
        background: "rgba(20,20,20,0.95)",
        borderLeft: "1px solid rgba(255,255,255,0.1)",
        overflowY: "auto",
        padding: 16,
        transform: visible ? "translateX(0)" : "translateX(100%)",
        transition: "transform 0.2s ease",
        zIndex: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <span style={{ color: "#fff", fontWeight: 600, fontSize: 14 }}>Photo Info</span>
        <button
          onClick={onClose}
          style={{
            background: "none",
            border: "none",
            color: "#888",
            cursor: "pointer",
            fontSize: 18,
            padding: 0,
          }}
        >
          ×
        </button>
      </div>

      {photoInfoRows({
        originalFilename: info.originalFilename,
        title: info.title,
        width: info.width,
        height: info.height,
        mimeType: info.mimeType,
        sizeBytes: info.sizeBytes,
        dateTaken: info.effectiveDateTaken,
        cameraMake: info.exif.cameraMake,
        cameraModel: info.exif.cameraModel,
        fNumber: info.exif.fNumber,
        exposureTime: info.exif.exposureTime,
        iso: info.exif.iso,
        lensModel: info.exif.lensModel,
        orientation: info.exif.orientation,
        gpsLat: info.exif.gpsLat,
        gpsLon: info.exif.gpsLon,
      }, { keepCoreRows: true }).map((row) => (
        <InfoRow key={row.label} label={row.label} value={row.value} />
      ))}

      <div style={{ marginTop: 20 }}>
        <div style={{ color: "#888", fontSize: 12, marginBottom: 6 }}>Caption</div>
        {viewId !== null ? (
          <div style={{ color: "#ddd", fontSize: 12, whiteSpace: "pre-wrap" }}>
            {loading ? "Loading…" : caption || "No caption"}
          </div>
        ) : <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={saveCaption}
          disabled={loading}
          placeholder={loading ? "Loading…" : "Add a caption…"}
          style={{
            width: "100%",
            minHeight: 70,
            boxSizing: "border-box",
            background: "rgba(0,0,0,0.4)",
            color: "#ddd",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: 4,
            padding: 8,
            fontSize: 12,
            fontFamily: "inherit",
            resize: "vertical",
          }}
        />}
      </div>
    </div>
  );
}
