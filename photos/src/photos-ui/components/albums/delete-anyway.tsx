import React, { useCallback, useState } from "react";
import { DELETE_ANYWAY } from "@starkeep/photos-albums";
import type { Album } from "@/photos-lib/client";
import { Modal, buttonStyle } from "./modal";

interface Question {
  readonly album: Album;
  readonly answer: (yes: boolean) => void;
}

/**
 * The question whether to delete an album whose public link may stay live.
 *
 * The page holds it rather than the album's own view, because the cloud can
 * take a while to fail, and the member may have left the album by then. Only
 * "Delete album" answers yes. Escape and a press beside the dialog answer no.
 */
export function useDeleteAnyway(): {
  ask: (album: Album) => Promise<boolean>;
  dialog: React.ReactNode;
} {
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const ask = useCallback(
    (album: Album) =>
      new Promise<boolean>((resolve) => {
        const question: Question = {
          album,
          answer: (yes) => {
            setQuestions((list) => list.filter((q) => q !== question));
            resolve(yes);
          },
        };
        setQuestions((list) => [...list, question]);
      }),
    [],
  );
  const [open] = questions;
  return {
    ask,
    dialog: open ? (
      <Modal title={DELETE_ANYWAY.title} onClose={() => open.answer(false)}>
        <p style={{ margin: 0 }}>{DELETE_ANYWAY.message(open.album.title)}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" autoFocus style={buttonStyle} onClick={() => open.answer(false)}>
            {DELETE_ANYWAY.keep}
          </button>
          <button type="button" style={{ ...buttonStyle, color: "#f88" }} onClick={() => open.answer(true)}>
            {DELETE_ANYWAY.delete}
          </button>
        </div>
      </Modal>
    ) : null,
  };
}
