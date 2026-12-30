import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TextLink } from './buttons';
import { cx } from './helpers';
import styles from './picture-viewer.module.css';
import { Modal } from './sheet';
import { safeSource } from './source-link';
import { useSwipeAway } from './swipe-away';

export interface ViewerPicture {
  id: string;
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  /** Says more than the caption, such as who stands where. */
  detail?: string | null | undefined;
  /** For example "AI generated", or the name of the artist. */
  source: string;
  sourceUrl?: string | null | undefined;
  /** Buttons below the caption, for example "Open card". */
  actions?: ReactNode;
}

export interface PictureViewerProps {
  /** At least one. The reader swipes from one to the next. */
  pictures: readonly ViewerPicture[];
  /** The id of the picture that was tapped. */
  startAt?: string;
  onClose(): void;
}

const OVERVIEW_WIDTH = 150;

const lessMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Pictures over everything, one at a time. A tap switches between the whole picture and its largest size, and a swipe
 * up or down closes it.
 */
export const PictureViewer = ({ pictures, startAt, onClose }: PictureViewerProps) => {
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      pictures.findIndex(({ id }) => id === startAt),
    ),
  );
  // One can disappear while the viewer is open, for example after a tick was taken back on another device.
  const index = Math.min(at, pictures.length - 1);
  const picture = pictures[index];
  const strip = useRef<HTMLDivElement>(null);
  /** Where a button or key is scrolling to. The pictures it passes do not count. */
  const goal = useRef<number | null>(null);
  const area = useRef<HTMLDivElement>(null);
  /** The point that was tapped, as a share of the picture. Null while the whole picture is shown. */
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  /** Quarter turns to the left. Books print wide maps with their top at the right side of the page. */
  const [turns, setTurns] = useState(0);
  const swipeAway = useSwipeAway({ onAway: onClose, lessMotion });
  const [frame, setFrame] = useState({ left: 0, top: 0, width: 1, height: 1 });
  const width = picture?.width ?? 1;
  const height = picture?.height ?? 1;

  const show = useCallback(
    (next: number, isSmooth: boolean) => {
      const element = strip.current;
      if (next < 0 || next >= pictures.length || !element) return;
      goal.current = next;
      setAt(next);
      setTurns(0);
      element.scrollTo?.({
        left: next * element.clientWidth,
        behavior: isSmooth && !lessMotion() ? 'smooth' : 'instant',
      });
    },
    [pictures.length],
  );

  const isWhole = zoom === null;
  // The strip is new after the largest size, and its pictures get another width when the window does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only then, and not after every swipe.
  useLayoutEffect(() => {
    if (!isWhole) return;
    const place = () => {
      const element = strip.current;
      if (element) element.scrollLeft = (goal.current ?? index) * element.clientWidth;
    };
    goal.current = index;
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [isWhole]);

  useEffect(() => {
    if (!isWhole) return;
    const press = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      show(index + step, true);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [isWhole, index, show]);

  const follow = () => {
    const element = strip.current;
    if (!element?.clientWidth) return;
    const seen = Math.round(element.scrollLeft / element.clientWidth);
    if (goal.current !== null && goal.current !== seen) return;
    if (seen === index) return;
    goal.current = seen;
    setAt(seen);
    setTurns(0);
  };

  useLayoutEffect(() => {
    const element = area.current;
    if (!element || !zoom) return;
    element.scrollLeft = zoom.x * width - element.clientWidth / 2;
    element.scrollTop = zoom.y * height - element.clientHeight / 2;
  }, [zoom, width, height]);

  useEffect(() => {
    const element = area.current;
    if (!element || !zoom) return;
    const update = () =>
      setFrame({
        left: element.scrollLeft / width,
        top: element.scrollTop / height,
        width: Math.min(1, element.clientWidth / width),
        height: Math.min(1, element.clientHeight / height),
      });
    update();
    element.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      element.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [zoom, width, height]);

  if (!picture) return null;
  const { src, alt, caption, detail, source, actions } = picture;
  const link = safeSource(picture.sourceUrl);
  const percent = (value: number) => `${value * 100}%`;
  return (
    <Modal onClose={onClose} label={caption || alt || 'Picture'} className={styles.viewer}>
      <div className={styles.bar}>
        <button type="button" onClick={onClose}>
          <XIcon size={20} weight="bold" aria-hidden />
          Close
        </button>
        {!zoom && pictures.length > 1 && (
          <div className={styles.steps}>
            <button
              type="button"
              aria-label="Previous picture"
              disabled={index === 0}
              onClick={() => show(index - 1, true)}
            >
              <CaretLeftIcon size={20} weight="bold" aria-hidden />
            </button>
            <span role="status">
              {index + 1} of {pictures.length}
            </span>
            <button
              type="button"
              aria-label="Next picture"
              disabled={index === pictures.length - 1}
              onClick={() => show(index + 1, true)}
            >
              <CaretRightIcon size={20} weight="bold" aria-hidden />
            </button>
          </div>
        )}
        {!zoom && (
          <button type="button" onClick={() => setTurns((turns + 1) % 4)}>
            <ArrowCounterClockwiseIcon size={20} weight="bold" aria-hidden />
            Turn
          </button>
        )}
      </div>
      {zoom ? (
        <div ref={area} className={styles.zoomed}>
          <button type="button" aria-label="Show the whole picture" onClick={() => setZoom(null)}>
            <img src={src} alt={alt} width={width} height={height} />
          </button>
        </div>
      ) : (
        <div
          ref={strip}
          className={styles.strip}
          onScroll={follow}
          {...swipeAway}
          // From here on the finger decides, also in the middle of a step.
          onPointerDown={(event) => {
            goal.current = null;
            swipeAway.onPointerDown(event);
          }}
          onWheel={() => {
            goal.current = null;
          }}
        >
          {pictures.map((item, place) => (
            <div key={item.id} className={styles.whole} inert={place !== index}>
              <button
                type="button"
                aria-label="Show the largest size"
                onClick={(event) => {
                  const box = (
                    event.currentTarget.firstElementChild ?? event.currentTarget
                  ).getBoundingClientRect();
                  // A key press has no position, and the largest size is not turned. Then the middle is shown.
                  const pointed = event.detail > 0 && box.width > 0 && turns === 0;
                  const within = (value: number) => Math.min(1, Math.max(0, value));
                  setZoom({
                    x: pointed ? within((event.clientX - box.left) / box.width) : 0.5,
                    y: pointed ? within((event.clientY - box.top) / box.height) : 0.5,
                  });
                }}
              >
                {/* The next one is there before the finger is. The rest waits. */}
                {Math.abs(place - index) <= 1 && (
                  <img
                    src={item.src}
                    alt={item.alt}
                    width={item.width}
                    height={item.height}
                    className={cx(place === index && turns % 2 === 1 && styles.sideways)}
                    style={{ rotate: `${place === index ? turns * -90 : 0}deg` }}
                  />
                )}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className={styles.info}>
        {caption && <p className="t-name">{caption}</p>}
        {!zoom && detail && detail !== caption && <p className={cx('t-small', styles.detail)}>{detail}</p>}
        {zoom ? (
          <div className={styles.overview}>
            <div style={{ width: OVERVIEW_WIDTH }}>
              <img src={src} alt="" width={width} height={height} />
              <span
                style={{
                  left: percent(frame.left),
                  top: percent(frame.top),
                  width: percent(frame.width),
                  height: percent(frame.height),
                }}
              />
            </div>
            <p className="t-small">
              <strong>Largest size</strong>
              Drag to move. Tap to see the whole picture.
            </p>
          </div>
        ) : (
          <>
            <div className={styles.credit}>
              <span>{source}</span>
              {link && <TextLink href={link}>Source</TextLink>}
            </div>
            {actions && <div className={styles.actions}>{actions}</div>}
          </>
        )}
      </div>
    </Modal>
  );
};
