import { type Id, newId } from '@epigraph/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useNotes, useOps } from '../../data';
import { Button, ConfirmSheet, DiscardButton, MyNotes, Section, TextField } from '../../ui';
import { type NoteLink, useNoteDraft } from '../notes/draft';
import styles from './chapter-recap.module.css';

/** The reader's notes about one chapter. They are written in place, so a stray tap never loses a text. */
export const ChapterNotes = ({ bookId, chapterId }: { bookId: Id; chapterId: Id }) => {
  const notes = useNotes(bookId, { targetId: chapterId });
  const { dispatch } = useOps();
  const chapter: NoteLink = { type: 'chapter', id: chapterId };
  const isWaiting = useNoteDraft(null, chapter).value !== null;
  /** A note id, `new`, or null while nothing is written. A new note that waits is open again. */
  const [open, setOpen] = useState<Id | 'new' | null>(isWaiting ? 'new' : null);
  const draft = useNoteDraft(open === 'new' ? null : open, chapter);
  const [deleting, setDeleting] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const lastOpen = useRef(open);
  useEffect(() => {
    if (open === lastOpen.current) return;
    lastOpen.current = open;
    form.current?.querySelector('textarea')?.focus({ preventScroll: true });
    form.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  if (!notes) return null;
  const note = notes.find((row) => row.note.id === open)?.note ?? null;
  // A note that was deleted somewhere else stays open while it holds unsaved text, and becomes a new one.
  if (open === null || (open !== 'new' && !note && !draft.value)) {
    return (
      <MyNotes
        notes={notes.map((row) => row.note)}
        isWaiting={isWaiting}
        onAdd={() => setOpen('new')}
        onOpen={setOpen}
      />
    );
  }

  const noteId = note?.id ?? null;
  const saved = note?.text ?? '';
  const value = draft.value?.text ?? saved;
  const was = draft.value?.was ?? saved;
  const text = value.trim();
  const close = () => {
    draft.clear();
    setOpen(null);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!text) return;
    dispatch(
      noteId
        ? { type: 'note.edit', payload: { noteId, text, was } }
        : {
            type: 'note.add',
            payload: { noteId: newId(), bookId, targetType: 'chapter', targetId: chapterId, text },
          },
    );
    close();
  };
  return (
    <Section title="My notes" gap={12}>
      <form className={styles.editor} onSubmit={save} ref={form}>
        <TextField
          label={noteId ? 'Edit note' : 'New note'}
          hideLabel
          multiline
          maxLength={20_000}
          value={value}
          onChange={(next) =>
            next === saved ? draft.clear() : draft.save({ text: next, link: chapter, was })
          }
        />
        <div className={styles.answers}>
          <Button variant="small" type="submit" disabled={!text}>
            Save note
          </Button>
          <DiscardButton typed={value !== saved} onDiscard={close} />
          {noteId && (
            <Button variant="outline" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          )}
        </div>
      </form>
      <ConfirmSheet
        open={deleting}
        title="Delete this note?"
        text="It cannot be brought back."
        safeLabel="Keep"
        revealLabel="Delete note"
        onSafe={() => setDeleting(false)}
        onReveal={() => {
          setDeleting(false);
          if (noteId) dispatch({ type: 'note.delete', payload: { noteId } });
          close();
        }}
      />
    </Section>
  );
};
