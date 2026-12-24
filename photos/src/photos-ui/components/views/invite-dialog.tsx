import React, { useState } from "react";
import { createView } from "@/lib/library-views";
import { viewLink } from "@/lib/view-code";
import { Modal, buttonStyle, inputStyle, primaryButtonStyle } from "../albums/modal";

export const shortDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });

/** Makes the link that lets one other person view the member's photos. */
export function InviteDialog({ onCreated, onClose }: { onCreated: () => void; onClose: () => void }) {
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { code, expiresAt } = await createView();
      setLink({ url: viewLink(code), expiresAt });
      onCreated();
    } catch (err) {
      console.error("[photos] the link was not created:", err);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Let someone view your photos" onClose={onClose}>
      <p style={{ margin: 0, color: "#aaa" }}>Includes captions, albums, scans and screenshots</p>
      {link ? (
        <>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              readOnly
              value={link.url}
              aria-label="Link to view your photos"
              style={inputStyle}
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              style={primaryButtonStyle}
              onClick={() =>
                void navigator.clipboard?.writeText(link.url).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                })
              }
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p style={{ margin: 0, color: "#aaa", fontSize: 13 }}>
            Works for one person, until {shortDate(link.expiresAt)}
          </p>
        </>
      ) : null}
      {failed ? (
        <p role="alert" style={{ margin: 0, color: "#f88", fontSize: 13 }}>
          The link could not be created. Try again.
        </p>
      ) : null}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" style={buttonStyle} onClick={onClose}>
          {link ? "Done" : "Cancel"}
        </button>
        {link ? null : (
          <button type="button" style={primaryButtonStyle} disabled={busy} onClick={() => void create()}>
            {busy ? "Creating…" : "Create link"}
          </button>
        )}
      </div>
    </Modal>
  );
}
