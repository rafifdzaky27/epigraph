import { ArrowUUpLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowUUpLeft';
import { BookmarkSimpleIcon } from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { ListBulletsIcon } from '@phosphor-icons/react/dist/csr/ListBullets';
import { TextAaIcon } from '@phosphor-icons/react/dist/csr/TextAa';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { type CSSProperties, useState } from 'react';
import { cx, IconButton } from '../../ui';
import styles from './reader.module.css';

const number = (value: number) => value.toLocaleString('en');

/** "Page 812 of 1,180", or both pages where two lie side by side. */
export const pageText = (page: number, across: number, total: number): string =>
  across > 1 && page < total
    ? `Pages ${number(page)} and ${number(page + 1)} of ${number(total)}`
    : `Page ${number(page)} of ${number(total)}`;

export const BookmarkButton = ({ isMarked, onToggle }: { isMarked: boolean; onToggle(): void }) => (
  <button
    type="button"
    className={cx(styles.bookmark, isMarked && styles.marked)}
    aria-label="Bookmark"
    aria-pressed={isMarked}
    onClick={onToggle}
  >
    {isMarked ? <span className={styles.ribbon} aria-hidden /> : <BookmarkSimpleIcon size={24} aria-hidden />}
  </button>
);

interface TopBarProps {
  title: string;
  closeLabel: string;
  onLeave(): void;
  onContents(): void;
  onText(): void;
}

export const TopBar = ({ title, closeLabel, onLeave, onContents, onText }: TopBarProps) => (
  <header className={styles.topBar}>
    <IconButton icon={XIcon} label={closeLabel} onClick={onLeave} />
    <h1>{title}</h1>
    <IconButton icon={ListBulletsIcon} size={22} label="Contents and bookmarks" onClick={onContents} />
    <IconButton icon={TextAaIcon} size={23} label="Text" onClick={onText} />
  </header>
);

interface BottomBarProps {
  page: number;
  across: number;
  total: number;
  /** The page of the place before the last jump. */
  back: number | null;
  onBack(): void;
  onPage(page: number): void;
  /** Left out where asking is not possible. */
  onAsk: (() => void) | undefined;
}

export const BottomBar = ({ page, across, total, back, onBack, onPage, onAsk }: BottomBarProps) => {
  /** While the finger is on the slider. The book only opens there when it lets go. */
  const [wanted, setWanted] = useState<number | null>(null);
  const at = Math.min(total, wanted ?? page);
  const go = () => {
    if (wanted !== null && wanted !== page) onPage(wanted);
    setWanted(null);
  };
  return (
    <footer className={styles.bottomBar}>
      {back !== null && (
        <IconButton
          icon={ArrowUUpLeftIcon}
          size={21}
          label={`Back to page ${number(back)}`}
          onClick={onBack}
        />
      )}
      <div className={styles.slider}>
        <input
          type="range"
          aria-label="Page"
          aria-valuetext={pageText(at, across, total)}
          min={1}
          max={Math.max(1, total)}
          step={1}
          value={at}
          style={{ '--share': `${total > 1 ? ((at - 1) / (total - 1)) * 100 : 0}%` } as CSSProperties}
          onChange={(event) => setWanted(Number(event.target.value))}
          onPointerUp={go}
          onKeyUp={go}
          onBlur={go}
        />
        <p>{pageText(at, across, total)}</p>
      </div>
      {onAsk && (
        <span className={styles.ask}>
          <IconButton icon={ChatCircleIcon} size={23} label="Ask" onClick={onAsk} />
        </span>
      )}
    </footer>
  );
};
