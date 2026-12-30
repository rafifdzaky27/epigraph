import { type ChapterPages, type Id, lengthOf } from '@epigraph/shared';
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Flow } from './Flow';
import type { Layout } from './layout';
import { boxOfOffset, firstOffset } from './measure';
import styles from './reader.module.css';
import { type Goal, hasSelection, type Tapped, type ViewProps } from './view';

/** Before this many pixels nobody can tell a swipe from a tap. */
const START = 8;
/** Letting go after this many pixels turns the page, and so does a shorter flick. */
const FAR = 56;
const FAST = 0.35;
export const TURN_MS = 240;
/** A tap in this share of the width, at both sides, turns the page. */
const EDGE = 0.22;
/** Here iOS starts its own swipe back, which would leave the book. */
const SYSTEM_EDGE = 24;
/** A picture in the margin lies there too, and it needs its click. */
const isAtSystemEdge = (x: number, target: EventTarget | null) =>
  (x < SYSTEM_EDGE || x > window.innerWidth - SYSTEM_EDGE) &&
  !(target instanceof Element && target.closest('button'));

/** A turn is one page, or two where they lie side by side. */
interface At {
  chapterId: Id;
  turn: number;
  /** Where the chapter starts on the strip. */
  origin: number;
  /** Set until the page with this character is found. */
  wanted: number | null;
  /** The place on the page that was asked for. After a turn it is the first character. */
  offset: number | null;
  isAnimated: boolean;
}

const start = ({ chapterId, offset }: Goal): At => ({
  chapterId,
  turn: 0,
  origin: 0,
  wanted: offset,
  offset,
  isAnimated: false,
});

const columnOf = (box: DOMRect, flow: DOMRect, { width, gap }: Layout) =>
  Math.floor((box.left - flow.left + 2) / (width + gap));

export const turnsIn = (flow: HTMLElement, layout: Layout): number => {
  const boxes = flow.querySelector(':scope > [data-end]')?.getClientRects();
  const last = boxes?.[boxes.length - 1];
  if (!last) return 1;
  return Math.floor(columnOf(last, flow.getBoundingClientRect(), layout) / layout.across) + 1;
};

/** The first character of each page. After the text there are only the buttons. */
export const pageStarts = (flow: HTMLElement, layout: Layout, length: number): number[] => {
  const box = flow.getBoundingClientRect();
  return Array.from(
    { length: turnsIn(flow, layout) * layout.across },
    (_, page) => (page > 0 ? firstOffset(flow, (item) => columnOf(item, box, layout) < page) : 0) ?? length,
  );
};

const turnOf = (flow: HTMLElement, offset: number, layout: Layout): number => {
  if (offset <= 0) return 0;
  const box = boxOfOffset(flow, offset);
  if (!box) return turnsIn(flow, layout) - 1;
  return Math.max(0, Math.floor(columnOf(box, flow.getBoundingClientRect(), layout) / layout.across));
};

/**
 * The book in pages. Each chapter is one row of columns, and the chapters lie one after the other on a strip that
 * moves under the window, so a swipe goes from the end of a chapter to the next like any other.
 */
export const PagedView = ({
  ref,
  book,
  layout,
  measureKey,
  goal,
  names,
  labelOf,
  endOf,
  besideOf,
  onMeasured,
  onSeen,
  onTap,
  onToggleBars,
}: ViewProps) => {
  const [at, setAt] = useState(() => start(goal));
  const [last, setLast] = useState({ goal, measureKey });
  /** The chapters beside this one are on the strip. It follows when the page has stopped moving. */
  const [centre, setCentre] = useState(goal.chapterId);
  const [counts, setCounts] = useState<{ key: string; of: Record<Id, number> }>({ key: measureKey, of: {} });
  const strip = useRef<HTMLDivElement>(null);
  const shown = useRef(at);
  if (last.goal !== goal) {
    setLast({ goal, measureKey });
    setAt(start(goal));
    setCentre(goal.chapterId);
  } else if (last.measureKey !== measureKey) {
    setLast({ goal, measureKey });
    // Another size of the window or the text. The same words stay in front of the reader.
    setAt({ ...at, origin: 0, wanted: at.offset ?? 0, isAnimated: false });
    setCentre(at.chapterId);
  }

  const { chapters } = book;
  const placeOf = (id: Id) => chapters.findIndex(({ chapterId }) => chapterId === id);
  const middle = placeOf(centre);
  const here = Math.max(0, placeOf(at.chapterId));
  const mounted = chapters.filter((_, index) => index === here || Math.abs(index - middle) <= 1);
  const known = counts.key === measureKey ? counts.of : {};

  const flowOf = (id: Id) => strip.current?.querySelector<HTMLElement>(`[data-flow="${id}"]`) ?? null;
  const mountedIds = mounted.map(({ chapterId }) => chapterId).join(' ');

  // biome-ignore lint/correctness/useExhaustiveDependencies: measured once for every chapter and every layout.
  useLayoutEffect(() => {
    const found: Record<Id, number> = {};
    for (const id of mountedIds.split(' ')) {
      const flow = known[id] === undefined ? flowOf(id) : null;
      if (flow) found[id] = turnsIn(flow, layout);
    }
    if (Object.keys(found).length === 0) return;
    setCounts((now) => ({ key: measureKey, of: { ...(now.key === measureKey && now.of), ...found } }));
    for (const [id, turns] of Object.entries(found)) onMeasured(id, turns * layout.across);
  }, [mountedIds, measureKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only for a new goal or a new layout.
  useLayoutEffect(() => {
    if (at.wanted === null) return;
    const flow = flowOf(at.chapterId);
    if (flow) setAt({ ...at, turn: turnOf(flow, at.wanted, layout), wanted: null });
  }, [at, measureKey]);

  const move = useCallback((by: number, isAnimated: boolean) => {
    const element = strip.current;
    if (!element) return;
    element.style.transition = isAnimated ? `transform ${TURN_MS}ms cubic-bezier(0.25, 0.7, 0.3, 1)` : 'none';
    element.style.transform = `translate3d(${-by}px, 0, 0)`;
  }, []);
  const left = at.origin + at.turn * layout.step;
  useLayoutEffect(() => {
    shown.current = at;
    if (at.wanted === null) move(left, at.isAnimated);
  }, [at, left, move]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for every page that is shown.
  useEffect(() => {
    if (at.wanted !== null) return;
    const flow = flowOf(at.chapterId);
    const box = flow?.getBoundingClientRect();
    /** The first character from a column on. After the text there are only the buttons. */
    const from = (column: number) =>
      (flow && box && firstOffset(flow, (item) => columnOf(item, box, layout) < column)) ??
      lengthOf(chapters[here]?.pieces ?? []);
    const first = at.turn * layout.across;
    let { offset } = at;
    if (offset === null || !Number.isFinite(offset)) {
      offset = from(first);
      // The title fills the pages before this one. Offset 0 is the page of the title, so the next letter is taken.
      if (offset === 0 && first > 0 && from(first + layout.across) > 0) offset = 1;
      const found = { ...at, offset };
      shown.current = found;
      setAt((now) => (now === at ? found : now));
    }
    onSeen({
      chapterId: at.chapterId,
      offset,
      end: Math.max(offset + 1, from(first + layout.across)),
      pagesBefore: first,
      isTurned: at.isAnimated,
    });
  }, [at.chapterId, at.turn, at.wanted, measureKey]);

  useEffect(() => {
    if (centre === at.chapterId) return;
    // Laying out a chapter takes a moment, which a moving page would show.
    const timer = setTimeout(() => setCentre(at.chapterId), TURN_MS + 80);
    return () => clearTimeout(timer);
  }, [centre, at.chapterId]);

  /** False at both ends of the book. */
  const turn = (by: 1 | -1): boolean => {
    const now = shown.current;
    if (now.wanted !== null) return true;
    const count = known[now.chapterId] ?? 1;
    const next = now.turn + by;
    const go = (to: Partial<At>) => {
      const then: At = { ...now, offset: null, isAnimated: true, ...to };
      shown.current = then;
      setAt(then);
      return true;
    };
    if (next >= 0 && next < count) return go({ turn: next });
    const neighbour = chapters[placeOf(now.chapterId) + by]?.chapterId;
    if (!neighbour) return false;
    if (by > 0) return go({ chapterId: neighbour, turn: 0, origin: now.origin + count * layout.step });
    const before = known[neighbour];
    if (before === undefined) {
      setCentre(neighbour);
      return go({ chapterId: neighbour, wanted: Number.POSITIVE_INFINITY, isAnimated: false });
    }
    return go({ chapterId: neighbour, turn: before - 1, origin: now.origin - before * layout.step });
  };
  useImperativeHandle(ref, () => ({ turn: (by) => void turn(by) }));

  const touch = useRef<{
    id: number;
    x: number;
    y: number;
    at: number;
    isMoving: boolean;
    isSystem: boolean;
  }>(null);
  /** The click that some browsers send after a swipe is none. */
  const wasSwipe = useRef(false);
  const stage = useRef<HTMLDivElement>(null);

  const tap = (tapped: Tapped) => {
    if (onTap(tapped)) return;
    const box = stage.current?.getBoundingClientRect();
    const share = box ? (tapped.clientX - box.left) / Math.max(1, box.width) : 0.5;
    if (share < EDGE) turn(-1);
    else if (share > 1 - EDGE) turn(1);
    else onToggleBars();
  };

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    // React adds touch listeners that cannot prevent anything.
    const keep = (event: TouchEvent) => {
      const x = event.touches[0]?.clientX ?? 0;
      if (event.touches.length === 1 && isAtSystemEdge(x, event.target)) event.preventDefault();
    };
    element.addEventListener('touchstart', keep, { passive: false });
    return () => element.removeEventListener('touchstart', keep);
  }, []);

  const down = (event: PointerEvent) => {
    wasSwipe.current = false;
    // A mouse selects text by dragging. It has the edges, the wheel and the keys.
    if (!event.isPrimary || event.pointerType === 'mouse') {
      touch.current = null;
      return;
    }
    const isSystem = event.pointerType === 'touch' && isAtSystemEdge(event.clientX, event.target);
    touch.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      isMoving: false,
      isSystem,
    };
  };
  const drag = (event: PointerEvent) => {
    const from = touch.current;
    if (from?.id !== event.pointerId) return;
    const by = event.clientX - from.x;
    if (!from.isMoving) {
      if (Math.abs(by) < START || Math.abs(by) < Math.abs(event.clientY - from.y)) return;
      // The finger holds a word, or one of the two ends of a selection.
      if (hasSelection()) {
        touch.current = null;
        return;
      }
      from.isMoving = true;
      wasSwipe.current = true;
      stage.current?.setPointerCapture?.(event.pointerId);
    }
    const now = shown.current;
    const isEnd =
      by > 0
        ? now.turn === 0 && placeOf(now.chapterId) === 0
        : now.turn === (known[now.chapterId] ?? 1) - 1 && placeOf(now.chapterId) === chapters.length - 1;
    move(now.origin + now.turn * layout.step - (isEnd ? by / 4 : by), false);
  };
  const lift = (event: PointerEvent, isLetGo: boolean) => {
    const from = touch.current;
    if (from?.id !== event.pointerId) return;
    touch.current = null;
    if (!from.isMoving) {
      if (isLetGo && from.isSystem) tap(event);
      return;
    }
    const by = event.clientX - from.x;
    const isFast = Math.abs(by) / Math.max(1, event.timeStamp - from.at) > FAST;
    const isTurned = isLetGo && (Math.abs(by) > FAR || isFast) && turn(by < 0 ? 1 : -1);
    if (!isTurned) move(shown.current.origin + shown.current.turn * layout.step, true);
  };

  const wheel = useRef(0);
  let x = at.origin;
  const places = new Map<Id, number | null>([[at.chapterId, x]]);
  for (let index = here - 1; index >= 0; index -= 1) {
    const { chapterId } = chapters[index] as ChapterPages;
    const count = known[chapterId];
    if (count === undefined || !mountedIds.includes(chapterId)) break;
    x -= count * layout.step;
    places.set(chapterId, x);
  }
  x = at.origin;
  for (let index = here; index < chapters.length - 1; index += 1) {
    const count = known[(chapters[index] as ChapterPages).chapterId];
    if (count === undefined) break;
    x += count * layout.step;
    places.set((chapters[index + 1] as ChapterPages).chapterId, x);
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys and the buttons turn the page too.
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above.
    <div
      ref={stage}
      className={styles.paged}
      onPointerDown={down}
      onPointerMove={drag}
      onPointerUp={(event) => lift(event, true)}
      onPointerCancel={(event) => lift(event, false)}
      onClick={(event) => {
        if (wasSwipe.current) {
          wasSwipe.current = false;
          return;
        }
        tap(event);
      }}
      onWheel={({ deltaX, deltaY, timeStamp, ctrlKey }) => {
        const by = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
        // One push on a trackpad sends events for about a second.
        const isSame = timeStamp - wheel.current < 160;
        if (Math.abs(by) < 4 || ctrlKey) return;
        wheel.current = timeStamp;
        if (!isSame) turn(by > 0 ? 1 : -1);
      }}
    >
      <div ref={strip} className={styles.strip} style={{ left: layout.margin }}>
        {mounted.map((chapter) => {
          const place = places.get(chapter.chapterId);
          return (
            <section
              key={chapter.chapterId}
              className={styles.chapter}
              aria-label={labelOf(chapter.chapterId)}
              inert={chapter.chapterId !== at.chapterId}
              style={{
                left: place ?? 0,
                visibility: place == null || at.wanted !== null ? 'hidden' : 'visible',
              }}
              // The keyboard can reach a name on another page.
              onFocus={(event) => {
                if (!event.target.matches(':focus-visible')) return;
                const flow = flowOf(chapter.chapterId);
                const box = event.target.getClientRects()[0];
                if (!flow || !box) return;
                const to = Math.floor(columnOf(box, flow.getBoundingClientRect(), layout) / layout.across);
                if (to !== shown.current.turn) setAt({ ...shown.current, turn: to, offset: null });
              }}
            >
              <Flow
                chapter={chapter}
                label={labelOf(chapter.chapterId)}
                book={book}
                layout={layout}
                names={names}
                isPaged
                end={endOf(chapter)}
              />
              {besideOf(chapter, measureKey)}
            </section>
          );
        })}
      </div>
    </div>
  );
};
