import { type RefObject, useLayoutEffect } from 'react';

const positions = new Map<string, number>();
/** Rows arrive a few milliseconds after the first render, so the old height is not there at once. */
const WAIT_MS = 1000;

/**
 * Remembers how far an area was scrolled under `key`. With `restore` it goes back there, otherwise it
 * starts at the top.
 */
export const useScrollMemory = (ref: RefObject<HTMLElement | null>, key: string, restore: boolean): void => {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `restore` counts only when the key changes.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const target = restore ? (positions.get(key) ?? 0) : 0;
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
    const save = () => positions.set(key, element.scrollTop);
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
