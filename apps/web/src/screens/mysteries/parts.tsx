import type { Card, Chapter, Id, Mystery } from '@epigraph/shared';
import type { Icon } from '@phosphor-icons/react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useRecap } from '../../data';
import { paths } from '../../routes';
import { Button, ChapterSource, DiscardButton, type Draft, RowPortrait, TextField, useDraft } from '../../ui';
import { useChapterName } from '../chapter-name';
import styles from './mysteries.module.css';

/** A chapter of this book or of another book of the series. `undefined` while the device answers. */
export const useChapter = (chapterId: Id | null | undefined): Chapter | null | undefined => {
  const view = useRecap(chapterId ?? '');
  return view === undefined ? undefined : (view?.chapter ?? null);
};

/** Where a statement comes from. An unticked chapter has nothing to open, so it is only named. */
export const ChapterRef = ({ chapterId }: { chapterId: Id }) => {
  const chapter = useChapter(chapterId);
  const label = useChapterName(chapter);
  if (!chapter || !label) return null;
  return chapter.read ? (
    <ChapterSource to={paths.chapterRecap(chapter.bookId, chapter.id)} label={label} />
  ) : (
    <span className="t-small">{label}</span>
  );
};

export interface SelectFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
}

export const SelectField = ({ label, value, onChange, children }: SelectFieldProps) => {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </div>
  );
};

export interface Editor<T> extends Draft<T> {
  isOpen: boolean;
  open(): void;
  /** After saving, or when the reader throws the text away. */
  close(): void;
}

/** An editor that opens in place. It is open again when the reader comes back to a text that was not saved. */
export const useEditor = <T,>(target: string): Editor<T> => {
  const draft = useDraft<T>(target);
  const [isOpen, setOpen] = useState(draft.value !== null);
  return {
    ...draft,
    isOpen,
    open: () => setOpen(true),
    close: () => {
      draft.clear();
      setOpen(false);
    },
  };
};

export interface TextDraft {
  text: string;
  /** The saved text when the reader began. */
  was: string;
}

export interface TextFormProps {
  editor: Editor<TextDraft>;
  label: string;
  initial?: string;
  maxLength: number;
  /** Allows saving an empty box, which takes the text away. */
  allowEmpty?: boolean;
  submitLabel: string;
  onSubmit(text: string, was: string): void;
}

/** One text box with its two answers, opened in place. */
export const TextForm = ({
  editor,
  label,
  initial = '',
  maxLength,
  allowEmpty = false,
  submitLabel,
  onSubmit,
}: TextFormProps) => {
  const { text, was } = editor.value ?? { text: initial, was: initial };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value && !allowEmpty) return;
    onSubmit(value, was);
    editor.close();
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      <TextField
        label={label}
        value={text}
        onChange={(next) => (next === initial ? editor.clear() : editor.save({ text: next, was }))}
        maxLength={maxLength}
        multiline
      />
      <div className={styles.buttons}>
        <Button variant="small" type="submit" disabled={!allowEmpty && !text.trim()}>
          {submitLabel}
        </Button>
        <DiscardButton typed={text !== initial} onDiscard={editor.close} />
      </div>
    </form>
  );
};

/** A button that turns into an editor and gets the focus back when the editor closes. */
export const InPlace = <T,>({
  editor: { isOpen, open },
  icon,
  label,
  children,
}: {
  editor: Editor<T>;
  icon: Icon;
  label: string;
  children: ReactNode;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    if (isOpen === wasOpen.current) return;
    wasOpen.current = isOpen;
    box.current?.querySelector<HTMLElement>(isOpen ? 'textarea, input, select' : 'button')?.focus();
    // The focus shows only the first field, and the buttons below it would stay behind the navigation.
    if (isOpen) box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen]);
  return (
    <div ref={box}>
      {isOpen ? (
        children
      ) : (
        <Button variant="outline" icon={icon} onClick={open}>
          {label}
        </Button>
      )}
    </div>
  );
};

/** The first card of a mystery that has a picture, or else its first card. */
export const MysteryPicture = ({
  mystery,
  cards,
}: {
  mystery: Mystery;
  cards: readonly Card[] | undefined;
}) => {
  const own = mystery.cardIds.flatMap((id) => cards?.find((card) => card.id === id) ?? []);
  const card = own.find(({ heroImageId }) => heroImageId) ?? own[0];
  return <RowPortrait name={card?.name ?? '?'} imageId={card?.heroImageId ?? null} />;
};

/** The newest clue in the words of the book, and how many there are. */
export const MysterySummary = ({ mystery, line }: { mystery: Mystery; line: string }) => {
  const clue = mystery.status === 'open' ? mystery.clues.at(-1) : undefined;
  return (
    <>
      {clue && <span className={styles.lastClue}>{clue.text}</span>}
      <span className={styles.clueCount}>{line}</span>
    </>
  );
};
