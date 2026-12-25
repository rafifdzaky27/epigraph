import { chapterHeading, type Id, NoteTarget } from '@epigraph/shared';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { type FormEvent, useState } from 'react';
import { useBook, useCards, useChapters, useMysteries } from '../../data';
import type { NoteView } from '../../data/types';
import { Button, ConfirmSheet, DiscardButton, type Draft, ListRow, ScreenTitle, TextField } from '../../ui';
import { SelectField } from '../mysteries/parts';
import type { NoteDraft, NoteLink } from './draft';
import styles from './notes.module.css';

const KIND_NAMES: Record<NoteTarget, string> = {
  book: 'Book',
  chapter: 'Chapter',
  card: 'Card',
  mystery: 'Mystery',
};

export const parseLink = (value: string | null): NoteLink | null => {
  const [type, id] = value?.split(':') ?? [];
  const parsed = NoteTarget.safeParse(type);
  return parsed.success && id ? { type: parsed.data, id } : null;
};

/** What a new note can be about. Only what the reader has reached is offered. */
const TargetSelect = ({
  bookId,
  value,
  onChange,
}: {
  bookId: Id;
  value: NoteLink;
  onChange(link: NoteLink): void;
}) => {
  const book = useBook(bookId);
  const chapters = useChapters(bookId)?.filter((chapter) => chapter.read);
  const cards = useCards(bookId);
  const mysteries = useMysteries(bookId);
  const groups = [
    { label: 'Chapters', type: 'chapter', rows: chapters?.map((row) => [row.id, chapterHeading(row)]) },
    { label: 'Cards', type: 'card', rows: cards?.map((row) => [row.id, row.name]) },
    { label: 'Mysteries', type: 'mystery', rows: mysteries?.map((row) => [row.id, row.question]) },
  ] as const;
  return (
    <SelectField
      label="Linked to"
      value={`${value.type}:${value.id}`}
      onChange={(next) => {
        const link = parseLink(next);
        if (link) onChange(link);
      }}
    >
      {book && <option value={`book:${book.id}`}>The book as a whole</option>}
      {groups.map(
        ({ label, type, rows }) =>
          rows &&
          rows.length > 0 && (
            <optgroup key={type} label={label}>
              {rows.map(([id, name]) => (
                <option key={id} value={`${type}:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </SelectField>
  );
};

export interface NoteEditorProps {
  bookId: Id;
  /** Null writes a new note. */
  view: NoteView | null;
  draft: Draft<NoteDraft>;
  /** The note was deleted somewhere else while its text was being changed. */
  isGone: boolean;
  initialLink: NoteLink;
  onSave(text: string, link: NoteLink): void;
  onDelete(): void;
}

export const NoteEditor = ({
  bookId,
  view,
  draft,
  isGone,
  initialLink,
  onSave,
  onDelete,
}: NoteEditorProps) => {
  const saved = view?.note.text ?? '';
  const { text, link } = draft.value ?? { text: saved, link: initialLink };
  const typed = text !== saved;
  const [deleting, setDeleting] = useState(false);
  const change = (next: Omit<NoteDraft, 'was'>) => {
    const isSame = next.text === saved && next.link.id === initialLink.id;
    if (isSame) draft.clear();
    else draft.save({ ...next, was: draft.value?.was ?? saved });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) onSave(text.trim(), link);
  };
  return (
    <div data-note-editor>
      <ScreenTitle>{view ? 'Edit note' : 'New note'}</ScreenTitle>
      <form className={styles.editor} onSubmit={submit}>
        {isGone && <p className={styles.help}>This note was deleted. Save it to keep what you wrote.</p>}
        <TextField
          label="Your note"
          hideLabel
          value={text}
          onChange={(value) => change({ text: value, link })}
          maxLength={20_000}
          multiline
        />
        {view ? (
          <div className={styles.linked}>
            <h2 className={styles.linkedTitle}>Linked to</h2>
            {view.target ? (
              <ListRow
                title={view.target.label}
                detail={KIND_NAMES[view.note.targetType]}
                to={view.target.to}
              />
            ) : (
              <p className={styles.help}>
                {KIND_NAMES[view.note.targetType]} hidden or deleted. Your note stays here.
              </p>
            )}
          </div>
        ) : (
          <TargetSelect bookId={bookId} value={link} onChange={(next) => change({ text, link: next })} />
        )}
        <Button variant="main" type="submit" icon={CheckIcon} disabled={!text.trim()}>
          Save
        </Button>
        {typed && (
          <DiscardButton typed fullWidth onDiscard={draft.clear}>
            {view ? 'Discard changes' : 'Discard note'}
          </DiscardButton>
        )}
        {view && (
          <Button variant="outline" fullWidth icon={TrashIcon} onClick={() => setDeleting(true)}>
            Delete note
          </Button>
        )}
      </form>
      <ConfirmSheet
        open={deleting}
        title="Delete this note?"
        text="Your note is removed for good."
        safeLabel="Keep"
        revealLabel="Delete"
        onSafe={() => setDeleting(false)}
        onReveal={() => {
          setDeleting(false);
          onDelete();
        }}
      />
    </div>
  );
};
