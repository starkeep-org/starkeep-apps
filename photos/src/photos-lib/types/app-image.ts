import type { RenditionChoice } from "../rendition-resolution";

export interface AppImageExif {
  capturedAt: string | null;
  cameraMake: string | null;
  cameraModel: string | null;
  fNumber: number | null;
  exposureTime: string | null;
  iso: number | null;
  lensModel: string | null;
  gpsLat: number | null;
  gpsLon: number | null;
  /** EXIF tag 274 (1–8); used to correct display rotation */
  orientation: number | null;
  /**
   * Whether a reader that maps every field above has looked at this file's
   * header, and what it found. Null means nobody has looked yet, which is what
   * the viewer's backfill keys on — the fields above cannot answer that,
   * because a file legitimately carrying no EXIF looks identical to one nobody
   * has read.
   */
  present: boolean | null;
}

/**
 * How this image relates to its parent record. `null` for an original, which
 * has no parent.
 *
 * `parentId` says *which* record an image was derived from; this says *how*.
 * The column alone cannot express that, and reading `parentId !== null` as
 * "is a thumbnail" — which the grid used to do — silently mis-rendered every
 * crop as its source's thumbnail. The edge needed a type, not a different
 * home.
 */
export type DerivedKind = "thumbnail" | "crop";

/** Another member, and the view that opens this member's photos. */
export interface PhotoOwner {
  readonly viewId: string;
  readonly email: string;
}

/**
 * App-layer aggregation built from a DataRecord plus the image's metadata row.
 */
export interface AppImage {
  // From DataRecord
  id: string;
  /** The hash of the file's bytes, which is the same for the same file in every library. */
  contentHash?: string;
  mimeType: string;
  objectStorageKey: string;
  sizeBytes: number;
  createdAt: string; // serialized HLC
  updatedAt: string; // serialized HLC

  /**
   * The member whose photo this is, for a photo that stands among the own ones
   * and belongs to another member. Absent for an own photo, and in a place that
   * shows one library alone.
   */
  owner?: PhotoOwner;

  /** null for originals; the source record's ID for anything derived. */
  parentId: string | null;

  /**
   * What kind of derived image this is, read from Photos' own label on the
   * record. `null` for an original — and also for a derived image whose label
   * hasn't arrived yet, since a record and its labels share a request but not
   * a transaction. Treating "not yet labelled" as "an original" is the safe
   * direction: it shows a placeholder briefly rather than mis-typing an edge.
   */
  derivedKind: DerivedKind | null;

  /**
   * The albums this photo belongs to, read from its `photos/album` labels.
   * Empty for a photo in none, and for a record listed without labels.
   */
  albumIds?: readonly string[];

  /**
   * Resolved renditions, keyed by the pixel size that was **requested**.
   *
   * The client asks the server for target long edges and looks up exactly what
   * it asked for. It never names a size class, and never computes which class
   * it wants — it cannot, because classes are per-record maxima, so a class
   * named for 2560 px holds a 900 px file when its source was 900 px.
   *
   * Empty when the caller did not ask for variants, or when a record has none
   * derived yet. Both read the same way to a consumer: fall back to the inline
   * placeholder.
   */
  variants: Record<
    string,
    {
      url: string;
      width: number;
      height: number;
      /**
       * The variant's own Starkeep type (`image/jpeg`, `video/mp4`).
       *
       * Necessary, not decorative: a video's children include a poster *and* a
       * transcode at the same long edge — `video-poster-720p` and `video-720p`
       * are both 1280 — so resolution by size alone can hand back either, with
       * the tie broken on id. Without the type a client cannot tell them apart
       * and will eventually put a JPEG in a `<video>` element.
       *
       * Optional because a server that predates this still resolves correctly
       * for stills, where the ambiguity does not arise.
       */
      type?: string;
    }
  >;

  /**
   * Per requested size: the rung this record *should* have, and what to paint
   * until it does.
   *
   * This is what `variants` cannot express. A resolved variant is the rung that
   * best fits, and holding one, a client cannot distinguish "you have what you
   * asked for" from "it is still deriving" from "this photo's ladder never goes
   * that high" — three situations that need three different things on screen.
   *
   * Present for stills only. Ideal-and-fallback is a statement about the still
   * ladder, and a video's children include a poster and a transcode at the same
   * long edge, so "the rung at 1280" is not a well-formed question for one.
   * Video reads `variants`.
   */
  renditions?: Record<string, RenditionChoice>;

  /** Separately typed poster and playback choices for video records. */
  videoRenditions?: Record<
    string,
    {
      poster?: { url: string; width: number; height: number; type: string };
      playback?: { url: string; width: number; height: number; type: string };
    }
  >;

  /**
   * Base64 ThumbHash — a ~25-byte inline placeholder, rendered client-side with
   * **zero image requests**. Stage zero of progressive presentation: the grid
   * paints it once the tile's renditions answer says a file can load, before a
   * single byte of image data is fetched (PHOTOS-SHARE-065).
   */
  thumbHash: string | null;

  // From common_data_record_image_metadata
  width: number;
  height: number;
  exif: AppImageExif;

  originalFilename: string;

  /** captured_at metadata (EXIF) when present, falling back to createdAt. */
  effectiveDateTaken: string;

  // User-authored mutable fields (from app-specific syncable table)
  caption?: string | null;
  title?: string | null;
  dateTakenOverride?: string | null;
}
