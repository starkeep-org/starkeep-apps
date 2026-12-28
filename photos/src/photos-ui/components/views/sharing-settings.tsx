import React, { useEffect, useState } from "react";
import { useLibraryViews } from "@/lib/library-views";
import { buttonStyle } from "../albums/modal";
import { shortDate } from "./invite-dialog";

/** The views in Settings: who views the member's photos, whose photos the member views, and how to end each. */
export function SharingSettings({ onInvite }: { onInvite: () => void }) {
  const { views, reload, end } = useLibraryViews();
  // Somebody can have accepted a link since the page loaded.
  useEffect(() => {
    void reload();
  }, [reload]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  if (views === null) return null;

  const row = (id: string, name: string, detail: string, question: string) => (
    <div key={id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
      <span style={{ minWidth: 0, fontSize: 13, color: "#ddd", overflowWrap: "anywhere" }}>
        {name}
        <span style={{ display: "block", color: "#888", fontSize: 12 }}>{detail}</span>
      </span>
      <button
        type="button"
        aria-label={`End: ${name}`}
        disabled={busy !== null}
        style={buttonStyle}
        onClick={async () => {
          if (!confirm(question)) return;
          setBusy(id);
          setFailed(false);
          await end(id).catch(() => setFailed(true));
          setBusy(null);
        }}
      >
        End
      </button>
    </div>
  );

  return (
    <>
      {views.given.map((v) =>
        v.viewerEmail === null
          ? row(
              v.id,
              "Link not used yet",
              v.expiresAt === null ? "Waiting" : `Expires ${shortDate(v.expiresAt)}`,
              "End this link? Nobody can use it any more.",
            )
          : row(v.id, v.viewerEmail, "Views your photos", `End the view? ${v.viewerEmail} no longer sees your photos.`),
      )}
      {views.received.map((v) =>
        row(v.id, v.ownerEmail, "You view their photos", `End the view? You no longer see the photos of ${v.ownerEmail}.`),
      )}
      {failed ? (
        <p role="alert" style={{ margin: 0, color: "#f88", fontSize: 13 }}>
          The view could not be ended. Try again.
        </p>
      ) : null}
      <button type="button" style={{ ...buttonStyle, padding: "8px 12px", textAlign: "left" }} onClick={onInvite}>
        Let someone view your photos
      </button>
    </>
  );
}
