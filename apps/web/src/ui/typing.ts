import { type RefObject, useLayoutEffect } from 'react';

const NOT_TYPED = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'];

/** True for a field that opens the keyboard on a touch screen. */
export const isTextField = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement && !NOT_TYPED.includes(element.type));

/**
 * For the `ref` of a text field. Closes the keyboard before the field goes away. When Safari loses a field that
 * still has the focus, the bar above its keyboard stays behind and covers the navigation.
 */
export const blurOnLeave = (field: HTMLElement | null) => () => {
  if (field && document.activeElement === field) field.blur();
};

/** Long enough to load a screen over a slow connection, short enough not to leave a keyboard without a field. */
const WAIT_MS = 5000;

let stop: (() => void) | null = null;

/**
 * Opens the keyboard now, for a field on a screen that still has to load. Call it inside the tap: Safari
 * opens the keyboard only then, but it does let the focus move on from one field to another at any time.
 * So an invisible field takes the focus until `useWaitingKeyboard` gives it to the real one. What is typed
 * in the meantime goes to `onType`.
 */
export const openKeyboard = (text: string, onType: (text: string) => void): void => {
  stop?.();
  const stand = document.createElement('input');
  stand.value = text;
  stand.setAttribute('aria-label', 'Question');
  stand.autocomplete = 'off';
  stand.tabIndex = -1;
  // At least 16 px, or Safari zooms in. Inside the window, or it scrolls there.
  stand.style.cssText =
    'position:fixed;top:40%;left:20px;width:50%;height:44px;border:0;opacity:0;font-size:16px;pointer-events:none';
  stand.addEventListener('input', () => onType(stand.value));
  const timer = setTimeout(() => stop?.(), WAIT_MS);
  const end = () => {
    if (stop !== end) return;
    stop = null;
    clearTimeout(timer);
    stand.blur();
    stand.remove();
  };
  // Also when the reader closes the keyboard. Then the screen opens without it.
  stand.addEventListener('blur', end);
  document.body.append(stand);
  stop = end;
  stand.focus({ preventScroll: true });
};

/** The field that `openKeyboard` was called for. */
export const useWaitingKeyboard = (field: RefObject<HTMLInputElement | null>): void => {
  useLayoutEffect(() => {
    if (!stop || !field.current) return;
    field.current.focus({ preventScroll: true });
    field.current.setSelectionRange(field.current.value.length, field.current.value.length);
    stop?.();
  }, [field]);
};
