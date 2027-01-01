import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';
import { cx, IconButton, Modal } from '../../ui';
import styles from './panel.module.css';

/** Letting go this far down closes the sheet, and so does a short flick. */
const FAR = 90;
const FAST = 0.5;
const CLOSE_MS = 160;

/** A finger has gone this far before it is clear where it goes. */
const START = 8;

/**
 * Pulling a sheet down closes it: at its upper edge, or anywhere on it once its content is scrolled to the top. The
 * content goes on scrolling under the same finger until then.
 */
const usePull = (body: RefObject<HTMLElement | null>, isOff: boolean, onClose: () => void) => {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const content = body.current;
    const sheet = content?.closest('dialog');
    if (isOff || !content || !sheet) return;
    let from: { id: number; x: number; y: number; at: number; isPulling: boolean } | null = null;
    const find = (event: TouchEvent) =>
      [...event.changedTouches].find(({ identifier }) => identifier === from?.id);

    const start = (event: TouchEvent) => {
      const [touch] = event.touches;
      const target = event.target as HTMLElement;
      // A field keeps its own gestures: a cursor, a slider, a longer text.
      const isField = target.closest('input, textarea, select') !== null;
      from =
        touch && event.touches.length === 1 && !isField
          ? {
              id: touch.identifier,
              x: touch.clientX,
              y: touch.clientY,
              at: event.timeStamp,
              isPulling: false,
            }
          : null;
    };
    const move = (event: TouchEvent) => {
      const touch = find(event);
      if (!from || !touch) return;
      if (!from.isPulling) {
        if (content.contains(event.target as Node) && content.scrollTop > 0) {
          // The pull starts where the content arrives at its top.
          Object.assign(from, { x: touch.clientX, y: touch.clientY, at: event.timeStamp });
          return;
        }
        const down = touch.clientY - from.y;
        const aside = Math.abs(touch.clientX - from.x);
        if (down < -START || aside > Math.max(START, down)) {
          from = content.contains(event.target as Node) && aside <= START ? from : null;
          return;
        }
        if (down < START) return;
        from.isPulling = true;
        sheet.style.transition = 'none';
      }
      if (event.cancelable) event.preventDefault();
      sheet.style.transform = `translateY(${Math.max(0, touch.clientY - from.y - START)}px)`;
    };
    const end = (event: TouchEvent) => {
      const touch = find(event);
      const was = from;
      if (!was || !touch) return;
      from = null;
      if (!was.isPulling) return;
      const by = touch.clientY - was.y;
      const isFast = by > 24 && by / Math.max(1, event.timeStamp - was.at) > FAST;
      sheet.style.transition = `transform ${CLOSE_MS}ms ease-out`;
      if (event.type === 'touchend' && (by > FAR || isFast)) {
        sheet.style.transform = 'translateY(100%)';
        setTimeout(() => close.current(), CLOSE_MS);
      } else sheet.style.transform = '';
    };
    // React adds touch listeners that cannot prevent the scrolling.
    sheet.addEventListener('touchstart', start, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: false });
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
    return () => {
      sheet.removeEventListener('touchstart', start);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchend', end);
      sheet.removeEventListener('touchcancel', end);
    };
  }, [body, isOff]);
};

export interface PanelProps {
  title: string;
  /** Read out, but not shown on a sheet. A panel beside the page always shows it. */
  isTitleHidden?: boolean;
  /** Beside the page instead of over it. */
  isBeside: boolean;
  /** Fills the window up to its upper part. */
  isTall?: boolean;
  onClose(): void;
  /** Stays in place above the content. */
  top?: ReactNode;
  /** Stays in place at the lower edge. */
  foot?: ReactNode;
  children: ReactNode;
}

/** What is called up while reading. A sheet from below, or a panel beside the page where there is room. */
export const Panel = ({
  title,
  isTitleHidden,
  isBeside,
  isTall,
  onClose,
  top,
  foot,
  children,
}: PanelProps) => {
  const id = useId();
  const aside = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  usePull(body, isBeside, onClose);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!isBeside) return;
    const before = document.activeElement;
    aside.current?.focus({ preventScroll: true });
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close.current();
    };
    window.addEventListener('keydown', press);
    return () => {
      window.removeEventListener('keydown', press);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [isBeside]);

  const isHeadShown = isBeside || !isTitleHidden;
  const content = (
    <>
      <div className={styles.head}>
        {!isBeside && <span className={styles.grip} aria-hidden />}
        <div className={cx(styles.titleRow, !isHeadShown && 'visually-hidden')}>
          <h2 id={id} className="t-heading">
            {title}
          </h2>
          {isHeadShown && <IconButton icon={XIcon} size={22} label="Close" onClick={onClose} />}
        </div>
        {top}
      </div>
      <div ref={body} className={styles.body} data-panel-body>
        {children}
      </div>
      {foot && <div className={styles.foot}>{foot}</div>}
    </>
  );
  if (isBeside) {
    return (
      <aside ref={aside} tabIndex={-1} className={styles.beside} aria-labelledby={id}>
        {content}
      </aside>
    );
  }
  return (
    <Modal onClose={onClose} labelledBy={id} className={cx(styles.sheet, isTall && styles.tall)}>
      {content}
    </Modal>
  );
};
