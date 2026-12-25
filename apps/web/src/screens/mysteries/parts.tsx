import { type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import type { Icon } from '@phosphor-icons/react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useRecap } from '../../data';
import { paths } from '../../routes';
import { Button, ChapterSource, TextField } from '../../ui';
import styles from './mysteries.module.css';

/** A chapter of this book or of another book of the series. `undefined` while the device answers. */
export const useChapter = (chapterId: Id | null | undefined): Chapter | null | undefined => {
  const view = useRecap(chapterId ?? '');
  return view === undefined ? undefined : (view?.chapter ?? null);
};

/** Where a statement comes from. An unticked chapter has nothing to open, so it is only named. */
export const ChapterRef = ({ chapterId }: { chapterId: Id }) => {
  const chapter = useChapter(chapterId);
  if (!chapter) return null;
  const label = chapterLabel(chapter);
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

export interface TextFormProps {
  label: string;
  initial?: string;
  maxLength: number;
  /** Allows saving an empty box, which takes the text away. */
  allowEmpty?: boolean;
  submitLabel: string;
  onSubmit(text: string): void;
  onCancel(): void;
}

/** One text box with its two answers, opened in place. */
export const TextForm = ({
  label,
  initial = '',
  maxLength,
  allowEmpty = false,
  submitLabel,
  onSubmit,
  onCancel,
}: TextFormProps) => {
  const [text, setText] = useState(initial);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (value || allowEmpty) onSubmit(value);
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      <TextField label={label} value={text} onChange={setText} maxLength={maxLength} multiline />
      <div className={styles.buttons}>
        <Button variant="small" type="submit" disabled={!allowEmpty && !text.trim()}>
          {submitLabel}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

/** A button that turns into an editor and gets the focus back when the editor closes. */
export const InPlace = ({
  icon,
  label,
  children,
}: {
  icon: Icon;
  label: string;
  children(close: () => void): ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>('textarea, input, select')?.focus();
    else if (wasOpen.current) box.current?.querySelector('button')?.focus();
    wasOpen.current = open;
  }, [open]);
  return (
    <div ref={box}>
      {open ? (
        children(() => setOpen(false))
      ) : (
        <Button variant="outline" icon={icon} onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}
    </div>
  );
};
