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

/**
 * Makes a wide drawing smaller, down to `minScale`. What still does not fit is reached by scrolling sideways,
 * and fades out at the edge where there is more.
 */
export const ScrollBox = ({
  label,
  content,
  minScale = 1,
  focusX,
  children,
}: {
  label: string;
  content: { width: number; height: number };
  minScale?: number;
  /** Starts with this place in the middle. */
  focusX?: number | undefined;
  children: ReactNode;
}) => {
  const [ref, width] = useWidth<HTMLElement>();
  const scale = Math.min(1, Math.max(minScale, width / content.width));
  const drawn = content.width * scale;
  const scrolls = drawn > width + 1;
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (ref.current && scrolls && focusX !== undefined) ref.current.scrollLeft = focusX * scale - width / 2;
  }, [ref, scrolls, focusX, scale, width]);
  return (
    <section
      ref={ref}
      className={cx(
        styles.scroll,
        scrolls && styles.scrolls,
        scrolls && left > 1 && styles.moreLeft,
        scrolls && left < drawn - width - 1 && styles.moreRight,
      )}
      aria-label={label}
      tabIndex={scrolls ? 0 : undefined}
      onScroll={(event) => setLeft(event.currentTarget.scrollLeft)}
    >
      <div style={{ width: drawn, height: content.height * scale }}>
        <div className={styles.scaled} style={{ transform: scale < 1 ? `scale(${scale})` : undefined }}>
          {children}
        </div>
      </div>
    </section>
  );
};
