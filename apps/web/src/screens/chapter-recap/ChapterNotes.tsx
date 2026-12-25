import { type Id, newId } from '@epigraph/shared';
import { type FormEvent, useState } from 'react';
import { useNotes, useOps } from '../../data';
import { Button, ConfirmSheet, MyNotes, Section, TextField } from '../../ui';
import styles from './chapter-recap.module.css';

const startWriting = (form: HTMLFormElement | null) => {
  form?.querySelector('textarea')?.focus({ preventScroll: true });
  form?.scrollIntoView?.({ block: 'nearest' });
};

/** The reader's notes about one chapter. They are written in place, so a stray tap never loses a text. */
export const ChapterNotes = ({ bookId, chapterId }: { bookId: Id; chapterId: Id }) => {
  const notes = useNotes(bookId, { targetId: chapterId });
  const { dispatch } = useOps();
  const [draft, setDraft] = useState<{ noteId: Id | null; text: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  if (!notes) return null;
  if (!draft) {
    return (
      <MyNotes
        notes={notes.map(({ note }) => note)}
        onAdd={() => setDraft({ noteId: null, text: '' })}
        onOpen={(noteId) =>
          setDraft({ noteId, text: notes.find(({ note }) => note.id === noteId)?.note.text ?? '' })
        }
      />
    );
  }

  const { noteId } = draft;
  const text = draft.text.trim();
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!text) return;
    dispatch(
      noteId
        ? { type: 'note.edit', payload: { noteId, text } }
        : {
            type: 'note.add',
            payload: { noteId: newId(), bookId, targetType: 'chapter', targetId: chapterId, text },
          },
    );
    setDraft(null);
  };
  return (
    <Section title="My notes" gap={12}>
      <form className={styles.editor} onSubmit={save} ref={startWriting}>
        <TextField
          label={noteId ? 'Edit note' : 'New note'}
          hideLabel
          multiline
          maxLength={20_000}
          value={draft.text}
          onChange={(value) => setDraft({ noteId, text: value })}
        />
        <div className={styles.answers}>
          <Button variant="small" type="submit" disabled={!text}>
            Save note
          </Button>
          <Button variant="outline" onClick={() => setDraft(null)}>
            Cancel
          </Button>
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
          setDraft(null);
        }}
      />
    </Section>
  );
};
