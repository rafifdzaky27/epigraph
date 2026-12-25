import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen';
import { CardsIcon } from '@phosphor-icons/react/dist/csr/Cards';
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import { CaretUpIcon } from '@phosphor-icons/react/dist/csr/CaretUp';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { QuestionIcon } from '@phosphor-icons/react/dist/csr/Question';
import { Children, isValidElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, ChapterSource, Tap, type Target } from './buttons';
import { cx } from './helpers';
import styles from './rows.module.css';
import { Section } from './text';

/** A list with lines between its rows. Give every child a key. */
export const RowList = ({ children, gap = 13 }: { children: ReactNode; gap?: number }) => (
  <ul className={styles.list} style={{ '--row-gap': `${gap}px` } as React.CSSProperties}>
    {Children.toArray(children).map((child, index) => (
      <li key={isValidElement(child) ? child.key : index}>{child}</li>
    ))}
  </ul>
);

const NewClue = () => <span className={styles.newClue}>New clue</span>;

export type ListRowProps = {
  title: ReactNode;
  detail?: ReactNode;
  /** Shows "New clue" after the detail. */
  isNew?: boolean;
} & ({ to: string } | { onClick: () => void });

/** Mysteries, relationships, suggested questions. */
export const ListRow = (props: ListRowProps) => {
  const { title, detail, isNew } = props;
  const target: Target = 'to' in props ? { to: props.to } : { onClick: props.onClick };
  return (
    <Tap target={target} className={styles.row}>
      <span className={styles.rowText}>
        <span className="t-row">{title}</span>
        {(detail || isNew) && (
          <span className={cx('t-small', styles.detailLine)}>
            {detail && <span>{detail}</span>}
            {isNew && <NewClue />}
          </span>
        )}
      </span>
      <CaretRightIcon size={18} weight="bold" aria-hidden />
    </Tap>
  );
};

export const CardRow = ({ name, sentence, to }: { name: string; sentence: string; to: string }) => (
  <Link to={to} className={styles.row}>
    <span className={styles.rowText}>
      <span className="t-name">{name}</span>
      <span className="t-body">{sentence}</span>
    </span>
    <CaretRightIcon size={18} weight="bold" aria-hidden />
  </Link>
);

export interface CardNameCellProps {
  name: string;
  imageUrl?: string | undefined;
  to: string;
}

/** Stands in a grid of two or more columns with a gap of 16. */
export const CardNameCell = ({ name, imageUrl, to }: CardNameCellProps) => (
  <Link to={to} className={styles.nameCell}>
    {imageUrl && <img src={imageUrl} alt="" width={34} height={34} />}
    <span>{name}</span>
    <CaretRightIcon size={15} weight="bold" aria-hidden />
  </Link>
);

export interface ListItemProps {
  title: ReactNode;
  detail?: ReactNode;
  imageUrl?: string | undefined;
  isNew?: boolean;
  /** The row whose detail is open. */
  current: boolean;
  to: string;
}

/** A row of the list column on wide screens. */
export const ListItem = ({ title, detail, imageUrl, isNew, current, to }: ListItemProps) => {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);
  return (
    <Link ref={ref} to={to} className={styles.item} aria-current={current ? 'page' : undefined}>
      {imageUrl && <img src={imageUrl} alt="" width={34} height={34} />}
      <span className={styles.rowText}>
        <span className={styles.itemTitle}>{title}</span>
        {detail && <span className="t-small">{detail}</span>}
        {isNew && <NewClue />}
      </span>
    </Link>
  );
};

/** A quote from the book and the chapter it stands in. */
export const ClueQuote = ({ quote, to, label }: { quote: string; to: string; label: string }) => (
  <div className={styles.clue}>
    <blockquote>{quote}</blockquote>
    <ChapterSource to={to} label={label} />
  </div>
);

export interface SceneRowProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

export const SceneRow = ({ title, children, defaultOpen = false }: SceneRowProps) => {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const Caret = open ? CaretUpIcon : CaretDownIcon;
  return (
    <div>
      <h3>
        <button
          type="button"
          className={styles.sceneHead}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <span className="t-row">{title}</span>
          <Caret size={18} weight="bold" aria-hidden />
        </button>
      </h3>
      <div id={id} hidden={!open} className={cx('t-body', styles.sceneBody)}>
        {children}
      </div>
    </div>
  );
};

export interface ChapterEntryProps {
  to: string;
  label: string;
  children: ReactNode;
  /** Ends the line that joins the entries. */
  last?: boolean;
}

/** One chapter in the timeline of a card. */
export const ChapterEntry = ({ to, label, children, last }: ChapterEntryProps) => (
  <div className={cx(styles.entry, last && styles.lastEntry)}>
    <ChapterSource to={to} label={label} />
    <div className="t-reading">{children}</div>
  </div>
);

export interface SettingProps {
  name: string;
  detail?: ReactNode;
  /** A short value or a `Switch`. */
  trailing?: ReactNode;
}

export const Setting = ({ name, detail, trailing }: SettingProps) => (
  <div className={styles.setting}>
    <div className={styles.rowText}>
      <span className={styles.settingName}>{name}</span>
      {detail && <span className="t-small">{detail}</span>}
    </div>
    {/* 0 is a value too. */}
    {trailing !== undefined && trailing !== null && trailing !== false && (
      <div className={styles.settingValue}>{trailing}</div>
    )}
  </div>
);

const NOTE_ICONS = { chapter: BookOpenIcon, card: CardsIcon, mystery: QuestionIcon } as const;

export interface NoteRowProps {
  text: string;
  /** What the note is about. Leave it out while the target is hidden. */
  link?: { kind: keyof typeof NOTE_ICONS; label: string; to: string } | undefined;
  /** Opens the editor. */
  onOpen(): void;
}

export const NoteRow = ({ text, link, onOpen }: NoteRowProps) => {
  const Glyph = link && NOTE_ICONS[link.kind];
  return (
    <div className={styles.note}>
      <button type="button" className="t-reading" onClick={onOpen}>
        {text}
      </button>
      {link && Glyph && (
        <Link to={link.to} className={styles.noteLink}>
          <Glyph size={19} aria-hidden />
          <span>{link.label}</span>
          <CaretRightIcon size={14} weight="bold" aria-hidden />
        </Link>
      )}
    </div>
  );
};

export interface MyNotesProps {
  notes: readonly { id: string; text: string }[];
  /** A new note was begun and not saved yet. */
  isWaiting?: boolean;
  onAdd(): void;
  onOpen(noteId: string): void;
}

/** The reader's notes at the end of a chapter, card or mystery. */
export const MyNotes = ({ notes, isWaiting, onAdd, onOpen }: MyNotesProps) => (
  <Section title="My notes" gap={12}>
    {notes.length === 0 ? (
      <p className={cx('t-body', styles.soft)}>No notes yet.</p>
    ) : (
      <RowList>
        {notes.map((note) => (
          <NoteRow key={note.id} text={note.text} onOpen={() => onOpen(note.id)} />
        ))}
      </RowList>
    )}
    <div>
      <Button variant="outline" icon={PlusIcon} onClick={onAdd}>
        {isWaiting ? 'Continue note' : 'Add note'}
      </Button>
    </div>
  </Section>
);
