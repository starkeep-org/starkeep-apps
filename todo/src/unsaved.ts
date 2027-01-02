/** What the person typed and Todo has not saved. This page alone holds it. */

/** By the ID of a task, a project or a team, for each form and field there: the text that nobody added yet, or that Todo could not save. */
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

/** By the place, the form and the text: the ID of an entry that failed. The cloud can have it, when only the answer got lost. */
const failed = new Map<string, string>();
const entryOf = (...names: string[]): string => names.join("\n");

/** The same ID at a second try, so nobody adds one text twice by it. */
export const idFor = (place: string, label: string, text: string, newId: () => string): string =>
  failed.get(entryOf(place, label, text)) ?? newId();

export function noteResult(place: string, label: string, text: string, id: string, saved: boolean): void {
  if (saved) failed.delete(entryOf(place, label, text));
  else failed.set(entryOf(place, label, text), id);
}

/** Each text field with a change that waits for the next pause in the typing. */
export const drafts = new Set<() => unknown>();
export const saveDrafts = (): void => drafts.forEach((save) => void save());

export const hasUnsent = (): boolean => unsent.size > 0;
