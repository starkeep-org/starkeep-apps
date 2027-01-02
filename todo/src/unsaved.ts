/** What the person typed and Todo has not saved. This page alone holds it. */

/**
 * By the ID of a task, a project or a team, for each form and field there: the texts that
 * nobody added yet, or that Todo could not save. The first one stands in the field, and the
 * others came back while it held a text.
 */
const unsent = new Map<string, Map<string, readonly string[]>>();
/** The place of a form that belongs to no team. */
export const NO_PLACE = "";
const listeners = new Set<() => void>();

export function onUnsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const textsIn = (place: string, label: string): readonly string[] => unsent.get(place)?.get(label) ?? [];
export const unsentIn = (place: string, label: string): string => textsIn(place, label)[0] ?? "";

function setTexts(place: string, label: string, texts: readonly string[]): void {
  const inPlace = unsent.get(place) ?? new Map<string, readonly string[]>();
  if (texts.length > 0) inPlace.set(label, texts);
  else inPlace.delete(label);
  if (inPlace.size > 0) unsent.set(place, inPlace);
  else unsent.delete(place);
  listeners.forEach((listener) => listener());
}

/** Keeps what stands in the field. An empty field takes the next text that came back. */
export const keepUnsent = (place: string, label: string, text: string): void =>
  setTexts(place, label, [...(text ? [text] : []), ...textsIn(place, label).slice(1)]);

/** Brings a text back that Todo could not save. */
export function giveBack(place: string, label: string, text: string): void {
  const [inField = "", ...others] = textsIn(place, label);
  setTexts(place, label, inField.trim() ? [inField, ...others, text] : [text, ...others]);
}

export const dropUnsent = (place: string): void => void unsent.delete(place);

const holdsText = (place: string): boolean => [...(unsent.get(place)?.values() ?? [])].flat().some((text) => text.trim());

/** Forgets the texts of the places that are gone, and answers these places. */
export function dropGone(isThere: (place: string) => boolean): string[] {
  const gone = [...unsent.keys()].filter((place) => place !== NO_PLACE && !isThere(place));
  const told = gone.filter(holdsText);
  gone.forEach(dropUnsent);
  return told;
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

export const hasUnsent = (): boolean => [...unsent.keys()].some(holdsText);
