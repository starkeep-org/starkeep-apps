/**
 * The files that the people of a project share. Starkeep keeps no shared files
 * yet, so the try brings a stand-in. As with an app's own files, the page moves
 * the bytes over a signed link, and the app's server never holds them.
 */
export interface SharedFiles {
  /** A link that takes one file of this type and size. */
  uploadLink(key: string, type: string, size: number): Promise<string>;
  /** A link that opens the file for whoever holds the link, for a short time. */
  viewLink(key: string): Promise<string>;
  /** What the store holds under the key, or null. */
  stat(key: string): Promise<{ type: string; size: number } | null>;
  remove(key: string): Promise<void>;
}
