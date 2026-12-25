import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { useEffect, useRef, useState } from 'react';
import { Button, cx } from '../../ui';
import styles from './Chapters.module.css';

const SHOWN_MS = 10_000;

/**
 * Says what changed and takes it back. It goes away by itself, but not while the reader points at it, and
 * not for somebody who uses the keyboard, because the way to the button may take longer.
 */
export const UndoBar = ({ text, onUndo, onGone }: { text: string; onUndo(): void; onGone(): void }) => {
  const [held, setHeld] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (held || document.activeElement?.matches(':focus-visible')) return;
    const timer = setTimeout(() => gone.current(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the message on the screen.
    <div
      className={cx('glass', styles.undo)}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{text}</span>
      <Button variant="small" icon={ArrowCounterClockwiseIcon} onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
};
