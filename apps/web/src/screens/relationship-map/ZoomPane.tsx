import { CornersOutIcon } from '@phosphor-icons/react/dist/csr/CornersOut';
import { MinusIcon } from '@phosphor-icons/react/dist/csr/Minus';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useWidth } from '../../diagrams/Drawing';
import type { Point } from '../../diagrams/geometry';
import { IconButton } from '../../ui';
import styles from './relationship-map.module.css';
import {
  fit,
  keepInside,
  MAX_SCALE,
  minScale,
  overflows,
  paneHeight,
  type Size,
  type View,
  zoomAt,
} from './view';

const STEP = 1.25;
const PAN = 60;
/** A finger that moves less than this taps. */
const SLOP = 6;

export interface ZoomPaneProps {
  label: string;
  content: Size;
  /** Stands in the middle when not everything fits. */
  focus: Point;
  /** The most the drawing may take. It is lower when the content needs less. */
  maxHeight: number;
  children: ReactNode;
}

/**
 * A frame that shows a drawing and lets it be moved and enlarged by touch, mouse, trackpad and keyboard.
 * While everything is visible, one finger scrolls the page as usual.
 */
export const ZoomPane = ({ label, content, focus, maxHeight, children }: ZoomPaneProps) => {
  const [ref, width] = useWidth<HTMLElement>();
  const height = paneHeight(width, content, maxHeight);
  const frame = { width, height };
  // Null shows everything, also after the window changes its size.
  const [chosen, setChosen] = useState<View | null>(null);
  const settle = (choice: View | null) =>
    choice ? keepInside(choice, frame, content) : fit(frame, content, focus);
  const view = settle(chosen);
  const movable = overflows(view, frame, content);
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<Point | null>(null);
  const dragged = useRef(false);

  const middle = { x: width / 2, y: height / 2 };
  // Several moves can arrive before the next drawing, so each one starts from the latest view.
  const zoom = (factor: number, at: Point = middle) =>
    setChosen((latest) => zoomAt(settle(latest), factor, at, frame, content));
  const pan = (x: number, y: number) =>
    setChosen((latest) => {
      const from = settle(latest);
      return keepInside({ ...from, x: from.x + x, y: from.y + y }, frame, content);
    });
  const place = (event: { clientX: number; clientY: number }): Point => {
    const box = ref.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };

  // React listens passively to the wheel, and then the browser would enlarge the whole page.
  const wheel = useRef<(event: WheelEvent) => void>(undefined);
  useEffect(() => {
    wheel.current = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * 0.01), place(event));
    };
  });
  useEffect(() => {
    const element = ref.current;
    const listen = (event: WheelEvent) => wheel.current?.(event);
    element?.addEventListener('wheel', listen, { passive: false });
    return () => element?.removeEventListener('wheel', listen);
  }, [ref]);

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    if (pointers.current.size === 0) {
      dragged.current = false;
      start.current = place(event);
    }
    pointers.current.set(event.pointerId, place(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = place(event);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!dragged.current) {
      const from = start.current ?? before;
      if (!other && Math.hypot(now.x - from.x, now.y - from.y) < SLOP) return;
      dragged.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    pointers.current.set(event.pointerId, now);
    if (other) {
      const distance = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      zoom(distance(now, other) / distance(before, other), {
        x: (now.x + other.x) / 2,
        y: (now.y + other.y) / 2,
      });
    } else if (movable) {
      pan(now.x - before.x, now.y - before.y);
    }
  };
  const onPointerEnd = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [PAN, 0],
      ArrowRight: [-PAN, 0],
      ArrowUp: [0, PAN],
      ArrowDown: [0, -PAN],
    };
    const move = moves[event.key];
    if (move && movable) pan(...move);
    else if (event.key === '+' || event.key === '=') zoom(STEP);
    else if (event.key === '-') zoom(1 / STEP);
    else if (event.key === '0') setChosen(null);
    else return;
    event.preventDefault();
  };

  /** Brings a person into view who was reached with the Tab key. */
  const onFocus = (event: React.FocusEvent<HTMLElement>) => {
    if (event.target === event.currentTarget || pointers.current.size > 0) return;
    const box = event.target.getBoundingClientRect();
    const from = place({ clientX: box.left, clientY: box.top });
    const to = place({ clientX: box.right, clientY: box.bottom });
    const shift = (low: number, high: number, space: number) =>
      low < 8 ? 8 - low : high > space - 8 ? space - 8 - high : 0;
    const x = shift(from.x, to.x, width);
    const y = shift(from.y, to.y, height);
    if (x !== 0 || y !== 0) pan(x, y);
  };

  return (
    <div>
      <section
        ref={ref}
        className={styles.pane}
        style={{ height, touchAction: movable ? 'none' : 'pan-y' }}
        data-movable={movable || undefined}
        aria-label={label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move the drawing
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onDragStart={(event) => event.preventDefault()}
        onClickCapture={(event) => {
          if (!dragged.current || event.detail === 0) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div
          className={styles.canvas}
          style={{
            width: content.width,
            height: content.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        >
          {children}
        </div>
      </section>
      <div className={styles.controls}>
        <IconButton
          icon={MinusIcon}
          label="Zoom out"
          disabled={view.scale <= minScale(frame, content) + 0.001}
          onClick={() => zoom(1 / STEP)}
        />
        <IconButton
          icon={PlusIcon}
          label="Zoom in"
          disabled={view.scale >= MAX_SCALE}
          onClick={() => zoom(STEP)}
        />
        <IconButton
          icon={CornersOutIcon}
          label="Reset view"
          disabled={chosen === null}
          onClick={() => setChosen(null)}
        />
      </div>
    </div>
  );
};
