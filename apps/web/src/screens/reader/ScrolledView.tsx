import { type Id, lengthOf } from '@epigraph/shared';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Flow } from './Flow';
import { boxOfOffset, firstOffset } from './measure';
import styles from './reader.module.css';
import type { ViewProps } from './view';

const LOOK_MS = 120;
/** So long without a movement, nobody notices that the page grows above the window. */
const STILL_MS = 260;

/** The book in one long column. The next chapter is added below in time, the one before only while nothing moves. */
export const ScrolledView = ({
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
  const { chapters } = book;
  const indexOf = (id: Id) =>
    Math.max(
      0,
      chapters.findIndex(({ chapterId }) => chapterId === id),
    );
  const [range, setRange] = useState(() => ({
    first: indexOf(goal.chapterId),
    last: indexOf(goal.chapterId),
  }));
  const [last, setLast] = useState({ goal, measureKey });
  const wanted = useRef<{ chapterId: Id; offset: number } | null>(goal);
  const seen = useRef<{ chapterId: Id; offset: number }>(goal);
  const main = useRef<HTMLDivElement>(null);
  /** Distance to the end before a chapter was added above. */
  const fromEnd = useRef<number | null>(null);
  const moved = useRef(false);
  if (last.goal !== goal) {
    setLast({ goal, measureKey });
    setRange({ first: indexOf(goal.chapterId), last: indexOf(goal.chapterId) });
    wanted.current = goal;
    moved.current = false;
  } else if (last.measureKey !== measureKey) {
    setLast({ goal, measureKey });
    wanted.current = seen.current;
  }

  const flows = () => [...(main.current?.querySelectorAll<HTMLElement>('[data-flow]') ?? [])];

  // biome-ignore lint/correctness/useExhaustiveDependencies: after every change of what is laid out.
  useLayoutEffect(() => {
    const element = main.current;
    if (!element) return;
    for (const flow of flows()) {
      onMeasured(flow.dataset.flow ?? '', Math.max(1, Math.ceil(flow.offsetHeight / layout.height)));
    }
    if (fromEnd.current !== null) element.scrollTop = element.scrollHeight - fromEnd.current;
    fromEnd.current = null;
    const to = wanted.current;
    const flow = to && flows().find(({ dataset }) => dataset.flow === to.chapterId);
    if (!flow) return;
    const top = element.getBoundingClientRect().top;
    const box = to.offset > 0 ? boxOfOffset(flow, to.offset) : flow.getBoundingClientRect();
    element.scrollTop += (box?.top ?? flow.getBoundingClientRect().bottom - element.clientHeight) - top;
    wanted.current = null;
  }, [range, last]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: looks at the page itself.
  useEffect(() => {
    const element = main.current;
    if (!element) return;
    let looking: ReturnType<typeof setTimeout> | undefined;
    let still: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      looking = undefined;
      const { top } = element.getBoundingClientRect();
      const flow = flows().find((item) => item.getBoundingClientRect().bottom > top + layout.lineHeight);
      const chapterId = flow?.dataset.flow;
      if (!flow || !chapterId) return;
      const length = lengthOf(chapters[indexOf(chapterId)]?.pieces ?? []);
      const offset = firstOffset(flow, (box) => box.bottom <= top + layout.lineHeight / 2) ?? length;
      const bottom = top + element.clientHeight;
      const end = Math.max(offset + 1, firstOffset(flow, (box) => box.top < bottom) ?? length);
      seen.current = { chapterId, offset };
      onSeen({ chapterId, offset, end, pagesBefore: null, isTurned: moved.current });
      const below = element.scrollHeight - element.scrollTop - element.clientHeight;
      if (below < 2 * element.clientHeight) {
        setRange((now) => (now.last < chapters.length - 1 ? { ...now, last: now.last + 1 } : now));
      }
    };
    const rest = () => {
      if (element.scrollTop > 1.5 * element.clientHeight) return;
      setRange((now) => {
        if (now.first === 0) return now;
        fromEnd.current = element.scrollHeight - element.scrollTop;
        return { ...now, first: now.first - 1 };
      });
    };
    const scroll = () => {
      moved.current = true;
      looking ??= setTimeout(look, LOOK_MS);
      clearTimeout(still);
      still = setTimeout(rest, STILL_MS);
    };
    look();
    still = setTimeout(rest, STILL_MS);
    element.addEventListener('scroll', scroll, { passive: true });
    return () => {
      clearTimeout(looking);
      clearTimeout(still);
      element.removeEventListener('scroll', scroll);
    };
  }, [range, last]);

  useImperativeHandle(ref, () => ({
    turn: (by) => {
      const element = main.current;
      element?.scrollBy({ top: by * (element.clientHeight - 2 * layout.lineHeight), behavior: 'smooth' });
    },
  }));

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a tap shows the bars, and the keyboard has its own way.
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above.
    <div
      ref={main}
      className={styles.scrolled}
      onClick={(event) => {
        if (!onTap(event)) onToggleBars();
      }}
    >
      {chapters.slice(range.first, range.last + 1).map((chapter) => (
        <section
          key={chapter.chapterId}
          className={styles.stacked}
          aria-label={labelOf(chapter.chapterId)}
          style={{ width: layout.width }}
        >
          <Flow
            chapter={chapter}
            label={labelOf(chapter.chapterId)}
            book={book}
            layout={layout}
            names={names}
            isPaged={false}
            end={endOf(chapter)}
          />
          {besideOf(chapter, measureKey)}
        </section>
      ))}
    </div>
  );
};
