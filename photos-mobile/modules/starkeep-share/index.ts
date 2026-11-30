/**
 * The JavaScript face of `StarkeepShareModule`: Android's share sheet, with
 * Photos' buttons and the strip of nearby photos.
 *
 * The module holds no decisions. `src/photos/share-request.ts` picks the files
 * and the buttons, and `src/ui/use-share.ts` answers a pressed button.
 */

import { requireOptionalNativeModule } from "expo";

/** What `addListener` returns. */
export interface ShareSubscription {
  remove(): void;
}

/** One file the share offers. */
export interface ShareItem {
  readonly recordId: string;
  /** A `file://` or `content://` URI this app can open. */
  readonly uri: string;
  readonly mimeType: string;
  /** The name a receiving app shows. */
  readonly displayName: string;
  readonly sizeBytes: number | null;
  /** A still the share sheet shows for an item that is not one, such as a video's poster. */
  readonly previewUri: string | null;
  readonly previewMimeType: string | null;
}

/** One of Photos' buttons in the share sheet's row. */
export interface ShareAction {
  readonly id: string;
  readonly label: string;
  readonly icon: "link" | "album";
}

export interface ShareActionEvent {
  readonly action: string;
  /** The record ids ticked when the button was pressed, in the share's order. */
  readonly recordIds: string[];
}

export interface StarkeepShare {
  /** Android's API level. 34 shows the row of buttons, 35 the strip too. */
  readonly sdkInt: number;
  /**
   * Open the share sheet on `items[focused]`, with the other items in the
   * strip and `actions` in the row. Resolves once the sheet is open.
   */
  share(
    items: readonly ShareItem[],
    focused: number,
    actions: readonly ShareAction[],
    title: string | null,
  ): Promise<void>;
  /** Open the share sheet with `text` alone, such as a link's address. */
  shareText(text: string, title: string | null): Promise<void>;
  /** Put `text` on the clipboard, under `label`. */
  copyText(text: string, label: string): void;
  addListener(event: "onAction", listener: (event: ShareActionEvent) => void): ShareSubscription;
}

/**
 * Null when the native module is not in the binary, as on a development client
 * built before it existed. The viewer then offers no "Share".
 */
export default requireOptionalNativeModule<StarkeepShare>("StarkeepShare");
