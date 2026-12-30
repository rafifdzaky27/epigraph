import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type PointerEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { cx, IconButton, Modal } from '../../ui';
import styles from './panel.module.css';

/** Letting go this far down closes the sheet, and so does a short flick. */
const FAR = 90;
const FAST = 0.5;

/** Pulling the upper edge of a sheet down closes it. */
const usePull = (onClose: () => void) => {
  const from = useRef<{ id: number; y: number; at: number } | null>(null);
  const sheetOf = (event: PointerEvent<HTMLElement>) => event.currentTarget.closest('dialog');
  const end = (event: PointerEvent<HTMLElement>, isLetGo: boolean) => {
    const start = from.current;
    if (start?.id !== event.pointerId) return;
    from.current = null;
    const by = event.clientY - start.y;
    const isFast = by > 12 && by / Math.max(1, event.timeStamp - start.at) > FAST;
    const sheet = sheetOf(event);
    if (isLetGo && (by > FAR || isFast)) onClose();
    else if (sheet) sheet.style.transform = '';
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || (event.target as HTMLElement).closest('button')) return;
      from.current = { id: event.pointerId, y: event.clientY, at: event.timeStamp };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const sheet = from.current?.id === event.pointerId && sheetOf(event);
      if (sheet)
        sheet.style.transform = `translateY(${Math.max(0, event.clientY - (from.current?.y ?? 0))}px)`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false),
  };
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
  /** Stays in place at the lower edge. */
  foot?: ReactNode;
  children: ReactNode;
}

/** What is called up while reading. A sheet from below, or a panel beside the page where there is room. */
export const Panel = ({ title, isTitleHidden, isBeside, isTall, onClose, foot, children }: PanelProps) => {
  const id = useId();
  const aside = useRef<HTMLElement>(null);
  const pull = usePull(onClose);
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
      <div className={styles.head} {...(!isBeside && pull)}>
        {!isBeside && <span className={styles.grip} aria-hidden />}
        <div className={cx(styles.titleRow, !isHeadShown && 'visually-hidden')}>
          <h2 id={id} className="t-heading">
            {title}
          </h2>
          {isHeadShown && <IconButton icon={XIcon} size={22} label="Close" onClick={onClose} />}
        </div>
      </div>
      <div className={styles.body}>{children}</div>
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
