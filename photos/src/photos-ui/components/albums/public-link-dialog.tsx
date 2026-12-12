import React, { useEffect, useRef, useState } from "react";
import { ALBUM_TITLE_MAX, normalizeAlbumTitle, type Album } from "@/photos-lib/client";
import {
  DEFAULT_LINK_LIFETIME,
  LINK_LIFETIMES,
  publicLinkUrl,
  type LinkLifetime,
  type PublicLink,
  type PublicLinksState,
} from "@/lib/albums-client";
import { Modal, buttonStyle, inputStyle, primaryButtonStyle } from "./modal";

/** "Expires 12 Nov 2026", "Expired", or "Never expires". */
export function expiryText(expiresAtMs: number | null, nowMs: number = Date.now()): string {
  if (expiresAtMs === null) return "Never expires";
  if (expiresAtMs <= nowMs) return "Expired";
  return `Expires ${new Date(expiresAtMs).toLocaleDateString(undefined, { dateStyle: "medium" })}`;
}

/** Whether a link still opens. */
export function isLive(link: PublicLink, nowMs: number = Date.now()): boolean {
  return link.expiresAtMs === null || link.expiresAtMs > nowMs;
}

export interface PublicLinkActions {
  create: (input: { title: string; lifetime: LinkLifetime }) => Promise<void>;
  changeLifetime: (link: PublicLink, lifetime: LinkLifetime) => Promise<void>;
  replace: (link: PublicLink) => Promise<void>;
  stop: (link: PublicLink) => Promise<void>;
}

/** What a link shows: an album, or one photo. */
export type LinkSubject =
  | { readonly kind: "album"; readonly album: Album }
  | { readonly kind: "photo"; readonly photoId: string; readonly name: string };

/**
 * The dialog's React key. It names the subject's kind, because the album view
 * beside the dialog is keyed by the bare album id, and two siblings with one
 * key leave a stale album on screen.
 */
export function linkDialogKey(subject: LinkSubject): string {
  return subject.kind === "album" ? `link:album:${subject.album.id}` : `link:photo:${subject.photoId}`;
}

/**
 * One album's or one photo's public link: create it, or copy, change, replace
 * or stop it.
 *
 * Links live in the cloud, so on the desktop the dialog needs this computer to
 * be signed in and online. When it is not, the dialog says why and offers to
 * try again.
 */
export function PublicLinkDialog({
  subject,
  state,
  link,
  actions,
  onRefresh,
  onClose,
}: {
  subject: LinkSubject;
  state: PublicLinksState | null;
  link: PublicLink | null;
  actions: PublicLinkActions;
  /** Read the links again. Never rejects. */
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const name = subject.kind === "album" ? subject.album.title : subject.name;
  const [title, setTitle] = useState(name);
  const [lifetime, setLifetime] = useState<LinkLifetime>(DEFAULT_LINK_LIFETIME);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Read the links again on every open, so a link made on another device, or by
  // a request that lost its answer, shows. A known link shows meanwhile.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void onRefresh().then(() => setReady(true));
    // Once per subject: the dialog is keyed by it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** `late` is what Photos says when the change fails after the dialog closed (question F113). The change can have landed and lost its answer. */
  const run = async (act: () => Promise<void>, late?: string) => {
    setBusy(true);
    setError(null);
    try {
      await act();
    } catch (err) {
      if (!open.current && late) alert(`${name}: ${late}`);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const disclosure = (
    <p style={{ margin: 0, color: "#aaa" }}>
      {subject.kind === "album"
        ? "Anyone with the link can see this album, including photos you add later."
        : "Anyone with the link can see this photo."}
    </p>
  );

  let body: React.ReactNode;
  if (state === null || (!ready && !link)) {
    body = <p style={{ margin: 0, color: "#888" }}>Loading…</p>;
  } else if (!state.available) {
    body = (
      <>
        <p style={{ margin: 0 }}>Public links need the cloud, and Photos cannot reach it right now.</p>
        <p style={{ margin: 0, color: "#888", fontSize: 13 }}>{state.reason}</p>
        <button
          type="button"
          style={{ ...primaryButtonStyle, alignSelf: "flex-start" }}
          disabled={busy}
          onClick={() => void run(onRefresh)}
        >
          Try again
        </button>
      </>
    );
  } else if (!state.mayPublish && !link) {
    body = (
      <p style={{ margin: 0 }}>
        Photos was not approved to publish public links when it was installed. Reinstall it from
        admin-web and approve public links to turn this on.
      </p>
    );
  } else if (link) {
    const url = publicLinkUrl(link.linkToken, state.viewerBaseUrl);
    body = (
      <>
        {disclosure}
        <div style={{ display: "flex", gap: 8 }}>
          <input readOnly value={url} aria-label="Public link" style={inputStyle} onFocus={(e) => e.target.select()} />
          <button
            type="button"
            style={primaryButtonStyle}
            onClick={() =>
              void navigator.clipboard?.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
            }
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p style={{ margin: 0, color: isLive(link) ? "#aaa" : "#f88", fontSize: 13 }}>
          {expiryText(link.expiresAtMs)}
        </p>
        <label style={{ display: "flex", alignItems: "center", gap: 8, color: "#aaa", fontSize: 13 }}>
          Lifetime from now
          <select
            value=""
            disabled={busy}
            onChange={(e) => {
              const value = e.target.value as LinkLifetime;
              if (value) void run(() => actions.changeLifetime(link, value), "The link may not have changed.");
            }}
            style={{ ...inputStyle, width: "auto" }}
          >
            <option value="" disabled>
              Change…
            </option>
            {LINK_LIFETIMES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            style={buttonStyle}
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  `Replace the link? The current link stops working, and the ${subject.kind} is shared at a new one.`,
                )
              ) {
                void run(() => actions.replace(link), "The link may not have changed.");
              }
            }}
          >
            Replace link
          </button>
          <button
            type="button"
            style={{ ...buttonStyle, color: "#f88" }}
            disabled={busy}
            onClick={() => {
              if (confirm("Stop sharing? Anyone holding the link loses access.")) {
                void run(() => actions.stop(link), "Sharing may still be on.");
              }
            }}
          >
            Stop sharing
          </button>
        </div>
      </>
    );
  } else {
    const valid = normalizeAlbumTitle(title) !== null;
    body = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void run(() => actions.create({ title: title.trim(), lifetime }), "The link may not have been created.");
        }}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        {disclosure}
        <label style={{ display: "flex", flexDirection: "column", gap: 6, color: "#aaa", fontSize: 13 }}>
          Title visitors see
          <input
            value={title}
            maxLength={ALBUM_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, color: "#aaa", fontSize: 13 }}>
          Link expires after
          <select
            value={lifetime}
            onChange={(e) => setLifetime(e.target.value as LinkLifetime)}
            style={inputStyle}
          >
            {LINK_LIFETIMES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={buttonStyle} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" style={primaryButtonStyle} disabled={!valid || busy}>
            Create link
          </button>
        </div>
      </form>
    );
  }

  return (
    <Modal title={`Public link: ${name}`} onClose={onClose}>
      {body}
      {error ? (
        <p role="alert" style={{ margin: 0, color: "#f88", fontSize: 13 }}>
          {error}
        </p>
      ) : null}
      {link || (state && (!state.available || !state.mayPublish)) ? (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="button" style={buttonStyle} onClick={onClose}>
            Done
          </button>
        </div>
      ) : null}
    </Modal>
  );
}
