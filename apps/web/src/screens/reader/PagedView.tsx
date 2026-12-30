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
import { type Curl, createCurl } from './curl';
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
/** For a page that slides, where the reader wants less motion or the next page is not laid out yet. */
const SLIDE_MS = 240;
/** For a sheet that turns over completely. */
const CURL_MS = 460;
/** Copies for the next turn are made when the reader has been still for so long. */
const PREPARE_MS = 450;
/** How much the fold leans when no finger holds the sheet, as from its lower corner. */
const LEAN = -0.09;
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

/** A sheet that is being turned. */
interface Turning {
  by: 1 | -1;
  to: At;
  size: { width: number; height: number; spine: number };
  /** Where its free edge is. */
  edge: number;
  lean: number;
  frame: number;
}

const likesMotion = () => window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;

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
 * moves under the window, so a swipe goes from the end of a chapter to the next like any other. A sheet of paper
 * with a copy of the page lies over it while a page is turned.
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
  const stage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const curl = useRef<Curl>(null);
  const turning = useRef<Turning>(null);
  /** The text looks different from its copies. */
  const isStale = useRef(false);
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
    element.style.transition = isAnimated
      ? `transform ${SLIDE_MS}ms cubic-bezier(0.25, 0.7, 0.3, 1)`
      : 'none';
    element.style.transform = `translate3d(${-by}px, 0, 0)`;
  }, []);
  const left = at.origin + at.turn * layout.step;
  useLayoutEffect(() => {
    shown.current = at;
    // While a sheet comes back over the page, that page stays below it.
    if (at.wanted === null && turning.current?.by !== -1) move(left, at.isAnimated && !turning.current);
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
    const timer = setTimeout(() => setCentre(at.chapterId), CURL_MS + 80);
    return () => clearTimeout(timer);
  }, [centre, at.chapterId]);

  const isAcross = layout.across === 2;
  const count = known[at.chapterId] ?? 1;
  const beforeId = at.turn === 0 ? chapters[here - 1]?.chapterId : undefined;
  const afterId = isAcross && at.turn >= count - 1 ? chapters[here + 1]?.chapterId : undefined;
  const prepare = useRef(() => {});
  prepare.current = () => {
    if (!curl.current || turning.current || at.wanted !== null) return;
    if (isStale.current) curl.current.forget();
    isStale.current = false;
    const front = beforeId ? [at.chapterId, beforeId] : [at.chapterId];
    curl.current.prepare({ front, back: isAcross ? [at.chapterId, ...(afterId ? [afterId] : [])] : front });
  };
  useEffect(() => {
    const sheet = paper.current;
    const text = strip.current;
    if (!sheet || !text || !likesMotion()) return;
    curl.current = createCurl(sheet, text);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver((changes) => {
      // The strip and the places of the chapters on it move with every turn. That changes no page.
      const isOfText = ({ type, target }: MutationRecord) =>
        target !== text && (type !== 'attributes' || target.parentElement !== text);
      if (!changes.some(isOfText)) return;
      isStale.current = true;
      clearTimeout(timer);
      timer = setTimeout(() => prepare.current(), PREPARE_MS);
    });
    observer.observe(text, { subtree: true, childList: true, characterData: true, attributes: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      if (turning.current) cancelAnimationFrame(turning.current.frame);
      turning.current = null;
      sheet.replaceChildren();
      curl.current = null;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these say which chapters the next turn can show.
  useEffect(() => {
    const timer = setTimeout(() => prepare.current(), PREPARE_MS);
    return () => clearTimeout(timer);
  }, [at.chapterId, beforeId, afterId, mountedIds, measureKey, at.wanted]);

  /** Where a turn leads. Null at both ends of the book. */
  const nextOf = (now: At, by: 1 | -1): At | null => {
    const turns = known[now.chapterId] ?? 1;
    const next: At = { ...now, turn: now.turn + by, offset: null, isAnimated: true };
    if (next.turn >= 0 && next.turn < turns) return next;
    const neighbour = chapters[placeOf(now.chapterId) + by]?.chapterId;
    if (!neighbour) return null;
    if (by > 0) return { ...next, chapterId: neighbour, turn: 0, origin: now.origin + turns * layout.step };
    const before = known[neighbour];
    // Not laid out yet, so its last page is found first.
    if (before === undefined)
      return { ...next, chapterId: neighbour, wanted: Number.POSITIVE_INFINITY, isAnimated: false };
    return { ...next, chapterId: neighbour, turn: before - 1, origin: now.origin - before * layout.step };
  };
  const placeOnStrip = ({ origin, turn: turns }: At) => origin + turns * layout.step;

  /** Puts the sheet away. The page that was chosen lies there already. */
  const finish = () => {
    const now = turning.current;
    if (!now) return;
    cancelAnimationFrame(now.frame);
    turning.current = null;
    move(placeOnStrip(shown.current), false);
    curl.current?.end();
    stage.current?.closest('main')?.removeAttribute('data-turning');
  };

  /** Lifts a sheet. Null where the page has to slide instead. */
  const lift = (by: 1 | -1): Turning | null => {
    finish();
    const now = shown.current;
    const to = nextOf(now, by);
    if (!curl.current || !to || to.wanted !== null || now.wanted !== null) return null;
    if (isStale.current) curl.current.forget();
    isStale.current = false;
    const [ahead, behind] = by > 0 ? [now, to] : [to, now];
    const size = curl.current.begin(ahead, isAcross ? behind : null, layout);
    if (!size) return null;
    const edge = by > 0 ? size.width : 2 * size.spine - size.width;
    turning.current = { by, to, size, edge, lean: LEAN, frame: 0 };
    curl.current.draw(edge, LEAN);
    if (by > 0) move(placeOnStrip(to), false);
    stage.current?.closest('main')?.toggleAttribute('data-turning', true);
    return turning.current;
  };

  /** Lets the sheet fall on one side. */
  const letFall = (isAhead: boolean) => {
    const now = turning.current;
    if (!now) return;
    const { width, spine } = now.size;
    const from = now.edge;
    const end = isAhead ? width : 2 * spine - width;
    const time = 160 + (CURL_MS - 160) * Math.min(1, Math.abs(end - from) / (2 * (width - spine)));
    let start: number | undefined;
    const step = (at: number) => {
      start ??= at;
      const share = Math.min(1, (at - start) / time);
      if (share >= 1) return finish();
      // Quick at first, as the finger was, and slow where it lands.
      const eased = share < 0.5 ? 2 * share * share : 1 - (2 - 2 * share) ** 2 / 2;
      now.edge = from + (end - from) * (eased * 0.6 + (1 - (1 - share) ** 3) * 0.4);
      curl.current?.draw(now.edge, now.lean);
      now.frame = requestAnimationFrame(step);
    };
    now.frame = requestAnimationFrame(step);
  };

  const go = (to: At) => {
    if (to.wanted !== null) setCentre(to.chapterId);
    shown.current = to;
    setAt(to);
  };

  /** False at both ends of the book. */
  const turn = (by: 1 | -1): boolean => {
    if (shown.current.wanted !== null) return true;
    const sheet = lift(by);
    const to = sheet?.to ?? nextOf(shown.current, by);
    if (!to) return false;
    go(to);
    if (sheet) letFall(by < 0);
    return true;
  };
  useImperativeHandle(ref, () => ({ turn: (by) => void turn(by) }));

  const touch = useRef<{
    id: number;
    x: number;
    y: number;
    at: number;
    isMoving: boolean;
    /** The finger holds a sheet, and the page does not slide. */
    isHeld: boolean;
    isSystem: boolean;
  }>(null);
  /** The click that some browsers send after a swipe is none. */
  const wasSwipe = useRef(false);

  const tap = (tapped: Tapped) => {
    if (!onTap(tapped)) onToggleBars();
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
      isHeld: false,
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
      from.isHeld = lift(by < 0 ? 1 : -1) !== null;
    }
    const sheet = turning.current;
    if (from.isHeld) {
      if (!sheet) return;
      const { width, height, spine } = sheet.size;
      const box = stage.current?.getBoundingClientRect();
      const start = from.x - (box?.left ?? 0);
      const middle = height / 2;
      const top = from.y - (box?.top ?? 0);
      // The sheet is nearly over when the finger has crossed the window, wherever it started.
      const room = Math.max(width * 0.4, sheet.by > 0 ? start : width - start);
      const way = Math.min(1, (Math.max(0, -by * sheet.by) / room) * 0.85) * 2 * (width - spine);
      sheet.edge = sheet.by > 0 ? width - way : 2 * spine - width + way;
      // Held at a corner it leans, and more when the finger goes up or down.
      sheet.lean = ((middle - top) / middle) * 0.14 + ((event.clientY - from.y) / height) * 0.45;
      curl.current?.draw(sheet.edge, sheet.lean);
      return;
    }
    const now = shown.current;
    const isEnd =
      by > 0
        ? now.turn === 0 && placeOf(now.chapterId) === 0
        : now.turn === (known[now.chapterId] ?? 1) - 1 && placeOf(now.chapterId) === chapters.length - 1;
    move(now.origin + now.turn * layout.step - (isEnd ? by / 4 : by), false);
  };
  const release = (event: PointerEvent, isLetGo: boolean) => {
    const from = touch.current;
    if (from?.id !== event.pointerId) return;
    touch.current = null;
    if (!from.isMoving) {
      if (isLetGo && from.isSystem) tap(event);
      return;
    }
    const by = event.clientX - from.x;
    const isFast = Math.abs(by) / Math.max(1, event.timeStamp - from.at) > FAST;
    const sheet = turning.current;
    if (from.isHeld) {
      if (!sheet) return;
      const way = -by * sheet.by;
      const isOver = isLetGo && way > 0 && (way > FAR || isFast);
      if (isOver) go(sheet.to);
      letFall(isOver ? sheet.by < 0 : sheet.by > 0);
      return;
    }
    const isTurned = isLetGo && (Math.abs(by) > FAR || isFast) && turn(by < 0 ? 1 : -1);
    if (!isTurned) move(shown.current.origin + shown.current.turn * layout.step, true);
  };

  const wheel = useRef(0);
  let x = at.origin;
  const places = new Map<Id, number | null>([[at.chapterId, x]]);
  for (let index = here - 1; index >= 0; index -= 1) {
    const { chapterId } = chapters[index] as ChapterPages;
    const turns = known[chapterId];
    if (turns === undefined || !mountedIds.includes(chapterId)) break;
    x -= turns * layout.step;
    places.set(chapterId, x);
  }
  x = at.origin;
  for (let index = here; index < chapters.length - 1; index += 1) {
    const turns = known[(chapters[index] as ChapterPages).chapterId];
    if (turns === undefined) break;
    x += turns * layout.step;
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
      onPointerUp={(event) => release(event, true)}
      onPointerCancel={(event) => release(event, false)}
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
      <div ref={paper} className={styles.paper} aria-hidden inert />
    </div>
  );
};
