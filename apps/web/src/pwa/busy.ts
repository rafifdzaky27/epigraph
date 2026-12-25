/**
 * Knows whether the page can start again without losing anything: no text is being written, no dialog is open
 * and no upload or write to the device is running.
 */
const FIELDS = 'textarea, input, [contenteditable]';
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file']);

let holds = 0;
let unsaved = 0;
const typedIn = new Set<HTMLElement>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/**
 * Keeps updates away until the returned function is called. With `isUnsaved` the browser also asks before the
 * reader closes the page.
 */
export const holdUpdates = (isUnsaved = false): (() => void) => {
  let isHeld = true;
  holds += 1;
  if (isUnsaved) unsaved += 1;
  return () => {
    if (!isHeld) return;
    isHeld = false;
    holds -= 1;
    if (isUnsaved) unsaved -= 1;
    changed();
  };
};

const isTextField = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement &&
  target.matches(FIELDS) &&
  !(target instanceof HTMLInputElement && NOT_TEXT.has(target.type));

const textOf = (field: HTMLElement) =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? field.value
    : (field.textContent ?? '');

/** A field counts until it is empty again or has left the page, as it does after sending or saving. */
const hasTypedText = (): boolean => {
  for (const field of typedIn) {
    if (!field.isConnected || textOf(field).trim() === '') typedIn.delete(field);
  }
  return typedIn.size > 0;
};

export const isBusy = (): boolean =>
  holds > 0 ||
  hasTypedText() ||
  isTextField(document.activeElement) ||
  document.querySelector('dialog[open], [role="dialog"]') !== null;

/** Calls `listener` whenever the answer of `isBusy` may be another one. */
export const watchBusy = (listener: () => void): void => {
  if (listeners.size === 0) {
    document.addEventListener(
      'input',
      (event) => {
        if (isTextField(event.target)) typedIn.add(event.target);
        changed();
      },
      true,
    );
    // Focus has moved and React has removed closed editors only after the event.
    for (const type of ['focusin', 'focusout', 'click']) {
      document.addEventListener(type, () => setTimeout(changed), true);
    }
    // Asks before the page closes with text that is stored nowhere. Browsers on phones ignore it.
    window.addEventListener('beforeunload', (event) => {
      if (unsaved > 0 || hasTypedText()) event.preventDefault();
    });
  }
  listeners.add(listener);
};
