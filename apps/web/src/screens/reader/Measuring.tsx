import { type Id, lengthOf } from '@epigraph/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Flow, type FlowProps } from './Flow';
import { pageStarts } from './PagedView';
import styles from './reader.module.css';

/** Between two chapters, and after the last touch, so that the page in front stays quick. */
const PAUSE_MS = 220;
const REST_MS = 1200;

interface MeasuringProps extends Omit<FlowProps, 'ref' | 'isPaged'> {
  onMeasured(chapterId: Id, starts: readonly number[]): void;
}

/** Lays out one chapter where nobody sees it, to learn where its pages start. */
export const Measuring = ({ onMeasured, ...flow }: MeasuringProps) => {
  const { chapter, layout } = flow;
  const [isTime, setTime] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = setTimeout(() => setTime(true), PAUSE_MS);
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setTime(true), REST_MS);
    };
    const signs = ['pointerdown', 'pointerup', 'keydown', 'wheel'] as const;
    for (const sign of signs) window.addEventListener(sign, wait, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const sign of signs) window.removeEventListener(sign, wait);
    };
  }, []);
  useLayoutEffect(() => {
    if (!isTime || !ref.current) return;
    onMeasured(chapter.chapterId, pageStarts(ref.current, layout, lengthOf(chapter.pieces)));
  }, [isTime, chapter, layout, onMeasured]);
  return isTime ? (
    <div className={styles.measuring} aria-hidden inert>
      <Flow ref={ref} isPaged {...flow} />
    </div>
  ) : null;
};
