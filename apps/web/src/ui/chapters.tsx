import { type Chapter, chapterLabel } from '@epigraph/shared';
import type { Icon } from '@phosphor-icons/react';
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise';
import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen';
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretUpIcon } from '@phosphor-icons/react/dist/csr/CaretUp';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { EyeIcon } from '@phosphor-icons/react/dist/csr/Eye';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Tap, type Target } from './buttons';
import styles from './chapters.module.css';
import { clueLabels } from './clue-labels';
import { cx } from './helpers';

/** What a chapter row needs. The chapters of a book that is being added fit as well. */
export type RowChapter = Pick<Chapter, 'kind' | 'number' | 'ord' | 'title' | 'titleHidden' | 'read'> &
  Partial<Pick<Chapter, 'recapState'>>;

const RECAP_NOTES = {
  none: null,
  ready: null,
  queued: 'waiting',
  running: 'being summarised',
  failed: 'not summarised',
  held: 'recap held back',
} as const;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The two lines of a row. An unread title is shown only when the server sent it. */
export const chapterLines = (
  chapter: RowChapter,
  skipped = false,
): { title: string; line: string | null } => {
  const label = chapterLabel(chapter);
  if (skipped) return { title: label, line: 'Skipped' };
  const note = chapter.read ? RECAP_NOTES[chapter.recapState ?? 'none'] : null;
  if (chapter.title) return { title: chapter.title, line: note ? `${label}, ${note}` : label };
  if (chapter.read) return { title: label, line: note ? capital(note) : 'Read' };
  return { title: label, line: chapter.titleHidden ? 'Title hidden' : null };
};

interface TickProps {
  id?: string;
  checked: boolean;
  label: string;
  dashed?: boolean;
  onToggle(): void;
}

const Tick = ({ id, checked, label, dashed, onToggle }: TickProps) => (
  <label className={cx(styles.tick, checked && styles.ticked, dashed && styles.dashed)}>
    <input
      id={id}
      type="checkbox"
      className="visually-hidden"
      aria-label={label}
      checked={checked}
      onChange={onToggle}
    />
    {checked && <CheckIcon size={17} weight="bold" aria-hidden />}
  </label>
);

const Trailing = ({ icon: Glyph, label, target }: { icon: Icon; label: string; target: Target }) => (
  <Tap target={target} className={styles.trailing}>
    <Glyph size={19} weight={Glyph === ArrowClockwiseIcon ? 'bold' : 'regular'} aria-hidden />
    <span>{label}</span>
  </Tap>
);

export interface ChapterRowProps {
  chapter: RowChapter;
  /** Unread, but later chapters are read. */
  skipped?: boolean;
  onToggle(): void;
  /** Address of the recap. The text of a read chapter opens it. */
  recapTo?: string | undefined;
  /** Asks for the hidden title. Show a `ConfirmSheet` first. */
  onShowTitle?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  /** Opens the row actions when the text is tapped. Without it and without a recap the text ticks. */
  onMore?: (() => void) | undefined;
}

export const ChapterRow = ({
  chapter,
  skipped = false,
  onToggle,
  recapTo,
  onShowTitle,
  onRetry,
  onMore,
}: ChapterRowProps) => {
  const id = useId();
  const { title, line } = chapterLines(chapter, skipped);
  const recap = chapter.read ? (chapter.recapState ?? 'none') : 'none';
  const text = (
    <>
      <span className={styles.title}>{title}</span>
      {line && <span className="t-small">{line}</span>}
    </>
  );
  return (
    <div className={cx(styles.chapter, chapter.read && styles.read, skipped && styles.skipped)}>
      <Tick
        id={id}
        checked={chapter.read}
        dashed={skipped}
        label={`${chapterLabel(chapter)}, read`}
        onToggle={onToggle}
      />
      {chapter.read && recapTo ? (
        <Link to={recapTo} className={styles.row}>
          <span className={styles.text}>{text}</span>
          {(recap === 'ready' || recap === 'held') && (
            <span className={styles.trailing}>
              <BookOpenIcon size={19} aria-hidden />
              <span>Recap</span>
            </span>
          )}
        </Link>
      ) : onMore ? (
        <button type="button" className={styles.text} onClick={onMore} aria-haspopup="dialog">
          {text}
        </button>
      ) : (
        <label htmlFor={id} className={styles.text}>
          {text}
        </label>
      )}
      {recap === 'failed' && onRetry && (
        <Trailing icon={ArrowClockwiseIcon} label="Try again" target={{ onClick: onRetry }} />
      )}
      {recap === 'running' && <HourglassMediumIcon size={19} className={styles.sign} aria-hidden />}
      {recap === 'queued' && <ClockIcon size={19} className={styles.sign} aria-hidden />}
      {!chapter.read && !skipped && chapter.titleHidden && onShowTitle && (
        <Trailing icon={EyeIcon} label="Show" target={{ onClick: onShowTitle }} />
      )}
    </div>
  );
};

export interface PartHeadProps {
  title: string;
  /** For example "Chapters 1 to 11, all read". */
  range?: string | undefined;
  open: boolean;
  ticked: boolean;
  /** Leave it out where the chapters are always shown. */
  onToggleOpen?: (() => void) | undefined;
  onToggleTick(): void;
}

export const PartHead = ({ title, range, open, ticked, onToggleOpen, onToggleTick }: PartHeadProps) => {
  const Caret = open ? CaretUpIcon : CaretDownIcon;
  const text = (
    <span className={styles.text}>
      <span className={styles.partTitle}>{title}</span>
      {range && <span className="t-small">{range}</span>}
    </span>
  );
  return (
    <div className={cx(styles.part, ticked && styles.read)}>
      <Tick checked={ticked} label={`All of ${title}, read`} onToggle={onToggleTick} />
      {onToggleOpen ? (
        <button type="button" className={styles.partText} aria-expanded={open} onClick={onToggleOpen}>
          {text}
          <Caret size={18} weight="bold" aria-hidden />
        </button>
      ) : (
        <h2 className={styles.partText}>{text}</h2>
      )}
    </div>
  );
};

export interface ReadingLineProps {
  /** Position of the reader, 0 to `total`. */
  read: number;
  total: number;
  /** Ticks above the line, in reading order. `label` is the short chapter number. */
  clues?: readonly { position: number; label: string }[];
  /** The range that is being searched for an answer. */
  searching?: readonly [from: number, to: number];
  /** Read out, for example "Chapter 9 of 15". */
  label: string;
}

export const ReadingLine = ({ read, total, clues, searching, label }: ReadingLineProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(350);
  const hasClues = clues !== undefined && clues.length > 0;

  // Only the labels above clues need the real width. Everything else is in percent.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!hasClues || !element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasClues]);

  const share = (position: number) => Math.min(1, Math.max(0, total > 0 ? position / total : 0));
  const percent = (position: number) => `${share(position) * 100}%`;
  const repeats = new Map<number, number>();
  const ticks = (clues ?? []).map(({ position }) => {
    const repeat = repeats.get(position) ?? 0;
    repeats.set(position, repeat + 1);
    return { key: `${position}-${repeat}`, left: `calc(${percent(position)} + ${repeat * 6}px)` };
  });
  const named = (clues ?? []).filter((clue, i, all) => all[i - 1]?.position !== clue.position);
  const labels = clueLabels(
    named.map((clue) => ({ x: share(clue.position) * width, text: clue.label })),
    width,
  );

  return (
    <div ref={ref} role="img" aria-label={label} className={cx(styles.line, hasClues && styles.withClues)}>
      <span className={styles.track} />
      {searching ? (
        <span
          className={styles.searching}
          style={{ left: percent(searching[0]), right: `calc(100% - ${percent(searching[1])})` }}
        />
      ) : (
        <span className={styles.done} style={{ width: percent(read) }} />
      )}
      <span className={styles.dot} style={{ left: `clamp(7px, ${percent(read)}, 100% - 7px)` }} />
      {ticks.map(({ key, left }) => (
        <span key={key} className={styles.clueTick} style={{ left }} />
      ))}
      {labels.map(({ x, text }) => (
        <span key={x} className={styles.clueLabel} style={{ left: x }}>
          {text}
        </span>
      ))}
    </div>
  );
};
