import React, { useEffect, useState } from "react";
import type { Album } from "@/photos-lib/client";
import { retainShown } from "@/photos-lib/selection";
import type { AlbumsState } from "@/lib/use-albums";
import { useSelection } from "../../context/selection-context";
import { SelectionBar } from "../selection/selection-bar";
import { AlbumPicker } from "./album-picker";

/**
 * What a selection raises: the bar, and the album picker behind its buttons.
 * Lives under the selection provider, beside the grid it selects from.
 */
export function SelectionLayer({
  shownIds,
  album,
  albums,
  onShareAlbum,
  onSharePhoto,
}: {
  shownIds: ReadonlySet<string>;
  /** The open album, or null in the library. */
  album: Album | null;
  albums: AlbumsState;
  /** Open the public-link dialog for an album just made from the selection. */
  onShareAlbum: (album: Album) => void;
  /** Open the public-link dialog for one photo, when the selection is one photo. */
  onSharePhoto: (photoId: string) => void;
}) {
  const selection = useSelection()!;
  const [picker, setPicker] = useState<null | "add" | "share">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A photo that leaves the shown list — deleted, or out of this album — leaves
  // the selection with it.
  useEffect(() => {
    const kept = retainShown(selection.selection, shownIds);
    if (kept !== selection.selection) selection.set(kept);
  }, [shownIds, selection]);

  // The bar outlives its selection during a change and while it says why one
  // failed: the member can take the last photo out in the meantime.
  const shown = selection.selecting || busy || error !== null;
  const clear = () => {
    selection.clear();
    setError(null);
  };

  // Escape ends a selection, when no dialog is open to take the key first. Not
  // during a change, as with "Clear": the bar must still say if it failed.
  useEffect(() => {
    if (!shown || picker || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, selection, picker, busy]);

  // A message belongs to the selection it is about. It can arrive after that
  // selection ended, so a new one clears it too.
  useEffect(() => setError(null), [selection.selecting]);

  if (!shown) return null;
  const ids = [...selection.selection.ids];

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setPicker(null);
      selection.clear();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Room for the bar, so it never covers the last row. */}
      <div style={{ height: 64 }} />
      <SelectionBar
        count={ids.length}
        inAlbum={album !== null}
        busy={busy}
        error={picker ? null : error}
        onAddToAlbum={() => {
          setError(null);
          setPicker("add");
        }}
        onRemoveFromAlbum={() => void run(() => albums.removeMembers(album!, ids))}
        onSetCover={() => void run(() => albums.setCover(album!, ids[0]!))}
        onShare={() => {
          setError(null);
          // One photo is shared as itself. More are shared by making an album.
          if (ids.length === 1) {
            onSharePhoto(ids[0]!);
            selection.clear();
            return;
          }
          setPicker("share");
        }}
        onClear={clear}
      />
      {picker ? (
        <AlbumPicker
          albums={albums.albums.filter((a) => a.id !== album?.id)}
          count={ids.length}
          createOnly={picker === "share"}
          busy={busy}
          error={error}
          onClose={() => setPicker(null)}
          onPick={(target) => void run(() => albums.addMembers(target, ids))}
          onCreate={(title) =>
            void run(async () => {
              const created = await albums.create(title);
              await albums.addMembers(created, ids);
              if (picker === "share") onShareAlbum(created);
            })
          }
        />
      ) : null}
    </>
  );
}
