import { type PointerEvent, useRef } from 'react';

/** Before this many pixels nobody can tell a swipe from a tap. */
const START = 8;
/** Letting go after this many pixels closes, */
const FAR = 110;
/** and so does a shorter flick with this many pixels in a millisecond. */
const FAST = 0.5;
/** The background is gone after this many pixels. */
const FADE_OVER = 320;
const LEAVE_MS = 160;

interface Swipe {
  id: number;
  x: number;
  y: number;
  at: number;
  isMoving: boolean;
}

export interface SwipeAwayOptions {
  onAway(): void;
  /** Leaves out the way to the edge of the screen. */
  lessMotion(): boolean;
}

/**
 * Closes a layer by a swipe up or down, as photo apps do. For an element with `touch-action: pan-x`: sideways the
 * browser scrolls it and cancels the pointer. The layer gets `--away`, from 0 to 1, for its background.
 */
export const useSwipeAway = ({ onAway, lessMotion }: SwipeAwayOptions) => {
  const swipe = useRef<Swipe | null>(null);
  /** The click that some browsers send after a swipe is none. */
  const wasSwipe = useRef(false);

  const place = (element: HTMLElement, by: number, isAnimated: boolean) => {
    const away = Math.min(1, Math.abs(by) / FADE_OVER);
    element.style.transition = isAnimated ? `transform ${LEAVE_MS}ms ease-out` : 'none';
    element.style.transform = by === 0 ? '' : `translateY(${by}px) scale(${1 - away * 0.12})`;
    element.closest('dialog')?.style.setProperty('--away', String(away));
  };

  const end = (event: PointerEvent<HTMLElement>, isLetGo: boolean) => {
    const from = swipe.current;
    if (from?.id !== event.pointerId) return;
    swipe.current = null;
    if (!from.isMoving) return;
    const element = event.currentTarget;
    const by = event.clientY - from.y;
    const isFast = Math.abs(by) / Math.max(1, event.timeStamp - from.at) > FAST;
    if (!isLetGo || !(Math.abs(by) > FAR || isFast)) return place(element, 0, true);
    if (lessMotion()) return onAway();
    place(element, Math.sign(by) * window.innerHeight, true);
    setTimeout(onAway, LEAVE_MS);
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      wasSwipe.current = false;
      // A second finger zooms. A mouse has the button and Escape.
      const isAlone = event.isPrimary && event.pointerType !== 'mouse';
      if (!isAlone && swipe.current?.isMoving) place(event.currentTarget, 0, true);
      swipe.current = isAlone
        ? { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, isMoving: false }
        : null;
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = swipe.current;
      if (from?.id !== event.pointerId) return;
      const by = event.clientY - from.y;
      if (!from.isMoving) {
        const aside = Math.abs(event.clientX - from.x);
        if (Math.max(Math.abs(by), aside) < START) return;
        if (aside >= Math.abs(by)) {
          swipe.current = null;
          return;
        }
        from.isMoving = true;
        wasSwipe.current = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      place(event.currentTarget, by, false);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false),
    onClickCapture: (event: { stopPropagation(): void; preventDefault(): void }) => {
      if (!wasSwipe.current) return;
      wasSwipe.current = false;
      event.stopPropagation();
      event.preventDefault();
    },
  };
};
