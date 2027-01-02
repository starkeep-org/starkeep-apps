/** What the person typed and Todo has not saved. This page alone holds it. */

/** By the ID of a task, a project or a team, for each empty form there: the text that nobody added yet. */
const unsent = new Map<string, Map<string, string>>();
/** The place of a form that belongs to no team. */
export const NO_PLACE = "";

export const unsentIn = (place: string, label: string): string => unsent.get(place)?.get(label) ?? "";

export function keepUnsent(place: string, label: string, text: string): void {
  const texts = unsent.get(place) ?? new Map<string, string>();
  if (text.trim()) texts.set(label, text);
  else texts.delete(label);
  if (texts.size > 0) unsent.set(place, texts);
  else unsent.delete(place);
}

export const dropUnsent = (place: string): void => void unsent.delete(place);

/** Forgets the texts of the places that are gone, and answers these places. */
export function dropGone(isThere: (place: string) => boolean): string[] {
  const gone = [...unsent.keys()].filter((place) => place !== NO_PLACE && !isThere(place));
  gone.forEach(dropUnsent);
  return gone;
}

/** Each text field with a change that waits for the next pause in the typing. */
export const drafts = new Set<() => unknown>();
export const saveDrafts = (): void => drafts.forEach((save) => void save());

export const hasUnsent = (): boolean => unsent.size > 0;
