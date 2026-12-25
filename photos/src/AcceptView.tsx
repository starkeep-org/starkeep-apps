/**
 * The question behind a link that lets the member view another member's photos.
 *
 * Opening the link changes nothing: the member's click sends its code. The
 * cloud names the other member only in the answer to that click.
 */
import React, { useState } from "react";
import { buttonStyle, primaryButtonStyle } from "./photos-ui/components/albums/modal";
import { AppNotAllowedError } from "./lib/app-refusal";
import { RequestFailedError } from "./lib/data-server-client";
import { acceptView, type LibraryViewsState } from "./lib/library-views";
import { forgetViewCode } from "./lib/view-code";

const GONE = "This link no longer works. It may have expired or been used.";
const OWN = "This is your own link. Send it to the other person.";
const FAILED = "Photos could not accept the link. Try again.";

export function AcceptView({
  code,
  views,
  onAccepted,
  onLeave,
}: {
  code: string;
  views: LibraryViewsState;
  onAccepted: (viewId: string) => void;
  onLeave: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** Whether the cloud has settled the link, so that another click cannot help. */
  const [settled, setSettled] = useState(false);

  const accept = async () => {
    setBusy(true);
    setMessage(null);
    const before = views.views ?? (await views.reload());
    try {
      const { id } = await acceptView(code);
      await views.reload();
      onAccepted(id);
      return;
    } catch (err) {
      const status = err instanceof RequestFailedError ? err.status : null;
      if (status !== 409 && before) {
        // The click can have counted although its answer got lost. A second one
        // then finds a used link, and only the list knows better.
        const known = new Set(before.received.map((v) => v.id));
        const now = (await views.reload())?.received.find((v) => !known.has(v.id));
        if (now) return onAccepted(now.id);
      }
      if (status === 404 || status === 409) {
        forgetViewCode();
        setSettled(true);
        setMessage(status === 409 ? OWN : GONE);
      } else {
        setMessage(err instanceof AppNotAllowedError ? err.message : FAILED);
      }
    }
    setBusy(false);
  };

  return (
    <div style={fullScreenStyle}>
      <div style={cardStyle}>
        <h1 style={{ margin: 0, fontSize: 17, color: "#fff" }}>View another person's photos?</h1>
        {message === null ? (
          <p style={{ margin: 0 }}>Someone sent you a link to view their photos.</p>
        ) : (
          <p role="alert" style={{ margin: 0, color: "#f88" }}>
            {message}
          </p>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={buttonStyle} onClick={onLeave} disabled={busy}>
            {settled ? "Open your photos" : "Not now"}
          </button>
          {settled ? null : (
            <button type="button" style={primaryButtonStyle} onClick={() => void accept()} disabled={busy}>
              {busy ? "Accepting…" : "Accept"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const fullScreenStyle: React.CSSProperties = {
  minHeight: "100vh",
  background: "#111",
  fontFamily: "sans-serif",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 20,
};

const cardStyle: React.CSSProperties = {
  background: "#1c1c1c",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 8,
  padding: 24,
  width: 400,
  maxWidth: "calc(100vw - 40px)",
  color: "#ddd",
  fontSize: 14,
  lineHeight: 1.5,
  display: "flex",
  flexDirection: "column",
  gap: 16,
};
