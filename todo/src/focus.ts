/** Keeps the keyboard's place when the control with the focus leaves the page. */
const CONTROLS = "a[href], button, input, select, textarea";

/** The control that had the focus last, and all controls of the page at that time. */
let last: HTMLElement | null = null;
let controls: HTMLElement[] = [];

const isThere = (element: HTMLElement) => element.isConnected && element.checkVisibility();
const canFocus = (element: HTMLElement) => isThere(element) && !element.matches(":disabled");

export function watchFocus(): () => void {
  const note = ({ target }: FocusEvent) => {
    last = target as HTMLElement;
    controls = [...document.querySelectorAll<HTMLElement>(CONTROLS)];
  };
  // In Safari, a click on a button leaves the focus nowhere. The person is then no longer at the last control.
  const click = () => {
    if (document.activeElement === document.body) last = null;
  };
  document.addEventListener("focusin", note);
  document.addEventListener("click", click, true);
  return () => {
    document.removeEventListener("focusin", note);
    document.removeEventListener("click", click, true);
  };
}

/** When the control with the focus is gone, the focus goes to `first`, or to the next control that is still there. */
export function keepFocus(first?: HTMLElement | null): void {
  if (!last || isThere(last)) return;
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && isThere(active)) return;
  const at = controls.indexOf(last);
  const next = at < 0 ? undefined : (controls.slice(at + 1).find(canFocus) ?? controls.slice(0, at).findLast(canFocus));
  (first ?? next ?? document.querySelector<HTMLElement>("main button"))?.focus();
}

const rows = () => [...document.querySelectorAll<HTMLElement>("main [data-task]")];

/** The task, those after it in the list, and then those before it from the nearest on. Empty when the list does not show it. */
export function tasksAround(id: string): string[] {
  const ids = rows().map((row) => row.dataset["task"]!);
  const at = ids.indexOf(id);
  return at < 0 ? [] : [...ids.slice(at), ...ids.slice(0, at).reverse()];
}

/** The first of these tasks that the list still shows, or the field for a new task. */
export function firstOf(tasks: string[]): HTMLElement | null {
  const shown = new Map(rows().map((row) => [row.dataset["task"], row]));
  const row = tasks.map((id) => shown.get(id)).find(Boolean);
  return row?.querySelector<HTMLElement>("button.title") ?? document.querySelector<HTMLElement>("main > form.add input");
}
