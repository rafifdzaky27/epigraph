import { type RefObject, useLayoutEffect } from 'react';

const STORED = 'epigraph:scrolled';

const stored = (): [string, number][] => {
  try {
    const entries: unknown = JSON.parse(sessionStorage.getItem(STORED) ?? '[]');
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
};
const positions = new Map<string, number>(stored());

// A phone drops the page while another app is open and loads it again later. The history comes back then, so the
// places have to as well.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  try {
    sessionStorage.setItem(STORED, JSON.stringify([...positions].slice(-200)));
  } catch {
    // Without storage the places last until the next reload.
  }
});

/** Rows arrive a few milliseconds after the first render, so the old height is not there at once. */
const WAIT_MS = 1000;

/**
 * Remembers how far an area was scrolled under `key`. With `restore` it goes back there, or else to the place
 * under the key `restore.from`. Without it, it starts at the top.
 */
export const useScrollMemory = (
  ref: RefObject<HTMLElement | null>,
  key: string,
  restore: { from?: string | undefined } | null,
): void => {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `restore` counts only when the key changes.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const target = restore ? (positions.get(key) ?? positions.get(restore.from ?? '') ?? 0) : 0;
    element.scrollTop = target;

    let observer: ResizeObserver | undefined;
    const stop = () => observer?.disconnect();
    if (target > 0 && element.scrollTop < target - 1 && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        element.scrollTop = target;
        if (element.scrollTop >= target - 1) stop();
      });
      for (const child of element.children) observer.observe(child);
    }
    const timer = setTimeout(stop, WAIT_MS);
    const save = () => {
      // Last used last, so that the oldest places are the ones that are not stored.
      positions.delete(key);
      positions.set(key, element.scrollTop);
    };
    element.addEventListener('scroll', save, { passive: true });
    element.addEventListener('wheel', stop, { passive: true });
    element.addEventListener('touchstart', stop, { passive: true });
    return () => {
      clearTimeout(timer);
      stop();
      element.removeEventListener('scroll', save);
      element.removeEventListener('wheel', stop);
      element.removeEventListener('touchstart', stop);
    };
  }, [ref, key]);
};
