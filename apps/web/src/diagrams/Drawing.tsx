import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cx } from '../ui';
import styles from './diagrams.module.css';
import type { Segment } from './geometry';

/** Width of an element. The drawing depends on it, so the first value is a narrow phone. */
export const useWidth = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(280);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
};

export type LineKind = 'subject' | 'quiet' | 'tree' | 'place' | 'move';

export const Lines = ({ segments, kind }: { segments: readonly Segment[]; kind: LineKind }) => (
  <path
    className={styles[kind]}
    d={segments
      .map(([a, b]) => `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
      .join('')}
  />
);

export interface SurfaceProps {
  width: number;
  height: number;
  /** Shapes under the names. They repeat what the text says, so they are not read out. */
  lines: ReactNode;
  children: ReactNode;
}

/** Lines in SVG, names as text on top, so that names wrap, can be focused and open their card. */
export const Surface = ({ width, height, lines, children }: SurfaceProps) => (
  <div className={styles.surface} style={{ width, height }}>
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      {lines}
    </svg>
    {children}
  </div>
);

/** Keeps a drawing at its readable size. What does not fit is reached by scrolling sideways. */
export const ScrollBox = ({
  label,
  contentWidth,
  focusX,
  children,
}: {
  label: string;
  contentWidth: number;
  /** Starts with this place in the middle. */
  focusX?: number | undefined;
  children: ReactNode;
}) => {
  const [ref, width] = useWidth<HTMLElement>();
  const scrolls = contentWidth > width + 1;
  useEffect(() => {
    if (ref.current && scrolls && focusX !== undefined) ref.current.scrollLeft = focusX - width / 2;
  }, [ref, scrolls, focusX, width]);
  return (
    <section
      ref={ref}
      className={cx(styles.scroll, scrolls && styles.scrolls)}
      aria-label={label}
      tabIndex={scrolls ? 0 : undefined}
    >
      {children}
    </section>
  );
};
