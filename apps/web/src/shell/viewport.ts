import { isTextField } from '../ui/typing';

/** Less than this is the bar above a hardware keyboard, or a window that Safari reports too low. */
const KEYBOARD_FROM = 120;
/** Safari needs this long to give the window its height back. */
const SETTLE_MS = 700;
/** After a return to the app the window gets its real size within this time, and not always with an event. */
const RETURN_MS = [0, 150, SETTLE_MS, 1500];

export interface Seen {
  /** Height without a keyboard. */
  full: number;
  /** Height that can be seen, without the effect of zooming in. */
  visible: number;
  /** A text field has the focus. */
  editing: boolean;
  /** The answer before this one. */
  open: boolean;
}

/**
 * Safari has no event for the keyboard, only a smaller visual viewport. The keyboard stays "open" until the
 * height is back, also without a focus: otherwise the navigation would jump above a keyboard that is closing.
 */
export const isKeyboardOpen = ({ full, visible, editing, open }: Seen): boolean =>
  full - visible > KEYBOARD_FROM && (editing || open);

export interface Screen {
  /** Height of the whole screen in the current orientation. */
  screen: number;
  window: number;
  safeTop: number;
}

/**
 * An app on the Home Screen of an iPhone can be lower than the screen, by the height of the status bar
 * (https://bugs.webkit.org/show_bug.cgi?id=313800). iOS decides that when the app is installed. The page
 * cannot draw into the missing strip, it only shows the background of `<html>`. With an inset at the top
 * the page starts at the top, so the strip is at the bottom.
 */
export const missingStrip = ({ screen, window, safeTop }: Screen): 'top' | 'bottom' | null => {
  const missing = screen - window;
  if (missing < 20 || missing > KEYBOARD_FROM) return null;
  return safeTop > 0 ? 'bottom' : 'top';
};

const isHomeScreenApp = () => (navigator as { standalone?: boolean }).standalone === true;

/**
 * Tells the styles what the browser does not: `data-keyboard` with `--keyboard` (how much of the window it
 * covers) and `--view-top` (how far Safari pushed the page up), and `data-strip` from `missingStrip`.
 */
export const watchViewport = (): (() => void) => {
  const root = document.documentElement;
  const view = window.visualViewport;
  if (!view) return () => undefined;
  let full = window.innerHeight;
  let width = window.innerWidth;
  let open = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returning: ReturnType<typeof setTimeout>[] = [];

  const showStrip = () => {
    const tall = window.innerHeight > window.innerWidth;
    const sides = [window.screen.width, window.screen.height].sort((a, b) => a - b) as [number, number];
    const [screen, across] = tall ? [sides[1], sides[0]] : [sides[0], sides[1]];
    // Beside another app on an iPad the window is lower than the screen on purpose.
    const fills = Math.abs(across - window.innerWidth) < 2;
    const safeTop = Number.parseFloat(getComputedStyle(root).getPropertyValue('--safe-top')) || 0;
    const strip =
      isHomeScreenApp() && fills ? missingStrip({ screen, window: window.innerHeight, safeTop }) : null;
    if (strip) root.dataset.strip = strip;
    else delete root.dataset.strip;
  };

  const reveal = () => {
    const field = document.activeElement;
    if (open && isTextField(field)) field?.scrollIntoView?.({ block: 'nearest' });
  };

  const update = () => {
    const visible = view.height * view.scale;
    const editing = isTextField(document.activeElement);
    if (window.innerWidth !== width || (!open && !editing)) full = window.innerHeight;
    else full = Math.max(full, window.innerHeight);
    width = window.innerWidth;

    const wasOpen = open;
    open = isKeyboardOpen({ full, visible, editing, open });
    const zoomed = view.scale > 1.05;
    const covered = open && !zoomed ? window.innerHeight - view.height - view.offsetTop : 0;
    root.toggleAttribute('data-keyboard', open);
    root.style.setProperty('--keyboard', `${Math.max(0, Math.round(covered))}px`);
    root.style.setProperty(
      '--view-top',
      `${open && !zoomed ? Math.max(0, Math.round(view.offsetTop)) : 0}px`,
    );

    if (open) requestAnimationFrame(reveal);
    else if (!editing) {
      // Safari can keep the page pushed up after the keyboard is gone.
      if (wasOpen && view.offsetTop > 0) window.scrollTo(0, 0);
      showStrip();
    }
  };

  const settle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // The window itself became lower while the reader was typing.
      if (open && !isTextField(document.activeElement)) open = false;
      update();
    }, SETTLE_MS);
  };
  const focus = () => {
    update();
    settle();
  };

  /**
   * iPadOS gives an app in the background other sizes, for its pictures in the app switcher, and can close the
   * keyboard there. The page is not told when it comes back, so fixed layers keep a size that is too small. The
   * nudge moves their edge for a moment, which makes Safari measure and paint them again.
   */
  const comeBack = () => {
    if (document.hidden) return;
    returning.forEach(clearTimeout);
    returning = RETURN_MS.map((ms, at) =>
      setTimeout(() => {
        if (!isTextField(document.activeElement)) open = false;
        root.style.setProperty('--nudge', at % 2 === 0 ? '-1px' : '0px');
        update();
      }, ms),
    );
  };

  view.addEventListener('resize', update);
  view.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  document.addEventListener('focusin', focus);
  document.addEventListener('focusout', settle);
  document.addEventListener('visibilitychange', comeBack);
  window.addEventListener('pageshow', comeBack);
  update();
  return () => {
    clearTimeout(timer);
    returning.forEach(clearTimeout);
    view.removeEventListener('resize', update);
    view.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
    document.removeEventListener('focusin', focus);
    document.removeEventListener('focusout', settle);
    document.removeEventListener('visibilitychange', comeBack);
    window.removeEventListener('pageshow', comeBack);
  };
};
