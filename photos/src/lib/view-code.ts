/**
 * The code of a link that lets the member view another member's photos.
 *
 * It stands behind `#` in the link, so no server and no log sees it. The
 * managed login page drops that part, so the code waits in this tab's storage
 * while the member signs in, and the address loses it before anything renders.
 */
import { useCallback, useEffect, useState } from "react";
import { withBasePath } from "./base-path";

const KEY = "starkeep:photosViewCode";
const IN_ADDRESS = /^#view=([A-Za-z0-9_-]+)$/;

/** For a browser that keeps no storage. The code then lasts as long as the page. */
let held: string | null = null;

/** Move a code out of the address. Answers whether there was one. */
export function takeViewCode(): boolean {
  const code = IN_ADDRESS.exec(window.location.hash)?.[1];
  if (code === undefined) return false;
  held = code;
  try {
    sessionStorage.setItem(KEY, code);
  } catch {
    // `held` stands in.
  }
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return true;
}

function heldViewCode(): string | null {
  try {
    return sessionStorage.getItem(KEY) ?? held;
  } catch {
    return held;
  }
}

export function forgetViewCode(): void {
  held = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

/** The code that waits for the member's answer, and how to put it away. */
export function useViewCode(): readonly [string | null, () => void] {
  const [code, setCode] = useState(heldViewCode);
  // A link opened in a tab that already shows Photos changes the address alone.
  useEffect(() => {
    const onHashChange = () => {
      if (takeViewCode()) setCode(heldViewCode());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const putAway = useCallback(() => {
    forgetViewCode();
    setCode(null);
  }, []);
  return [code, putAway];
}

/** The link that hands `code` to another person. */
export function viewLink(code: string): string {
  return `${window.location.origin}${withBasePath("/")}#view=${code}`;
}
