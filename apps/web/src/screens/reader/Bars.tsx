import { ArrowUUpLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowUUpLeft';
import { BookmarkSimpleIcon } from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { ListBulletsIcon } from '@phosphor-icons/react/dist/csr/ListBullets';
import { TextAaIcon } from '@phosphor-icons/react/dist/csr/TextAa';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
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
  /** Left out where asking is not possible. */
  onAsk: (() => void) | undefined;
}

export const BottomBar = ({ page, across, total, back, onBack, onAsk }: BottomBarProps) => (
  <footer className={styles.bottomBar}>
    <p>{pageText(Math.min(total, page), across, total)}</p>
    {back !== null && (
      <IconButton icon={ArrowUUpLeftIcon} size={21} label={`Back to page ${number(back)}`} onClick={onBack} />
    )}
    {onAsk && (
      <span className={styles.ask}>
        <IconButton icon={ChatCircleIcon} size={23} label="Ask" onClick={onAsk} />
      </span>
    )}
  </footer>
);
