import { type Card, chapterHeading, type Id, NoteTarget, normalizeText } from '@epigraph/shared';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { type FormEvent, useState } from 'react';
import { useBook, useCards, useChapters, useMysteries } from '../../data';
import { searchCards } from '../../data/search';
import type { NoteView } from '../../data/types';
import {
  Button,
  ConfirmSheet,
  DiscardButton,
  type Draft,
  ListRow,
  PickList,
  type PickOption,
  ScreenTitle,
  TextField,
} from '../../ui';
import { sortCards } from '../cards/view';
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

interface Target extends PickOption {
  type: NoteTarget;
}

/** What a new note can be about. Only what the reader has reached is offered. */
const TargetPicker = ({
  bookId,
  value,
  onChange,
}: {
  bookId: Id;
  value: NoteLink;
  onChange(link: NoteLink): void;
}) => {
  const book = useBook(bookId);
  const read = useChapters(bookId)?.filter((chapter) => chapter.read);
  const allCards = useCards(bookId);
  const allMysteries = useMysteries(bookId);
  if (!book || !read || !allCards || !allMysteries) return null;

  const whole: Target = { type: 'book', id: book.id, name: 'The book as a whole' };
  const chapters = read.toReversed().map((chapter): Target => {
    return { type: 'chapter', id: chapter.id, name: chapterHeading(chapter), detail: KIND_NAMES.chapter };
  });
  const cardTargets = (cards: readonly Card[]) =>
    cards.map((card): Target => ({ type: 'card', id: card.id, name: card.name, detail: KIND_NAMES.card }));
  const mysteries = allMysteries.map((mystery): Target => {
    return { type: 'mystery', id: mystery.id, name: mystery.question, detail: KIND_NAMES.mystery };
  });

  const [latest, ...earlier] = chapters;
  const likely = [
    whole,
    ...(latest ? [latest] : []),
    ...cardTargets(sortCards(allCards, 'main')),
    ...earlier,
    ...mysteries,
  ];
  const find = (search: string): Target[] => {
    const words = normalizeText(search).split(' ').filter(Boolean);
    if (words.length === 0) return likely;
    const fits = ({ name }: Target) => words.every((word) => normalizeText(name).includes(word));
    const cards = cardTargets(searchCards(allCards, search));
    return [...[whole, ...chapters].filter(fits), ...cards, ...mysteries.filter(fits)];
  };
  return (
    <PickList
      label="Linked to"
      placeholder="Search"
      find={find}
      chosen={likely.filter(({ type, id }) => type === value.type && id === value.id)}
      onChange={([option]) => {
        const target = likely.find(({ id }) => id === option?.id);
        if (target) onChange({ type: target.type, id: target.id });
      }}
      max={1}
    />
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
          <TargetPicker bookId={bookId} value={link} onChange={(next) => change({ text, link: next })} />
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
