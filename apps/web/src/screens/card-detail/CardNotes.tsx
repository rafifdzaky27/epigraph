import { type Id, type Note, newId } from '@epigraph/shared';
import { useState } from 'react';
import { useOps } from '../../data';
import { Button, ConfirmSheet, DiscardButton, type Draft, MyNotes, Sheet, TextField } from '../../ui';
import { type NoteDraft, type NoteLink, useNoteDraft } from '../notes/draft';
import styles from './CardDetail.module.css';

interface EditorProps {
  bookId: Id;
  cardId: Id;
  /** Null for a new note. */
  note: Note | null;
  draft: Draft<NoteDraft>;
  /** Keeps what was typed. */
  onClose(): void;
}

const Editor = ({ bookId, cardId, note, draft, onClose }: EditorProps) => {
  const { dispatch } = useOps();
  const saved = note?.text ?? '';
  const text = draft.value?.text ?? saved;
  const was = draft.value?.was ?? saved;
  const change = (value: string) =>
    value === saved ? draft.clear() : draft.save({ text: value, link: { type: 'card', id: cardId }, was });
  const [deleting, setDeleting] = useState(false);
  const save = () => {
    const value = text.trim();
    if (note) dispatch({ type: 'note.edit', payload: { noteId: note.id, text: value, was } });
    else {
      dispatch({
        type: 'note.add',
        payload: { noteId: newId(), bookId, targetType: 'card', targetId: cardId, text: value },
      });
    }
    draft.clear();
    onClose();
  };
  if (note && deleting) {
    return (
      <ConfirmSheet
        open
        title="Delete this note?"
        text="This cannot be undone."
        safeLabel="Keep"
        revealLabel="Delete"
        onSafe={() => setDeleting(false)}
        onReveal={() => {
          dispatch({ type: 'note.delete', payload: { noteId: note.id } });
          draft.clear();
          onClose();
        }}
      />
    );
  }
  return (
    <Sheet open onClose={onClose} title={note ? 'Edit note' : 'New note'}>
      <div className={styles.editor}>
        <TextField
          label="Note"
          hideLabel
          multiline
          focusFirst
          maxLength={20000}
          value={text}
          onChange={change}
        />
        <Button variant="main" disabled={!text.trim()} onClick={save}>
          Save
        </Button>
        {text !== saved && (
          <DiscardButton
            typed
            onDiscard={() => {
              draft.clear();
              onClose();
            }}
          >
            {note ? 'Discard changes' : 'Discard note'}
          </DiscardButton>
        )}
        {note && (
          <Button variant="outline" onClick={() => setDeleting(true)}>
            Delete note
          </Button>
        )}
      </div>
    </Sheet>
  );
};

export const CardNotes = ({ bookId, cardId, notes }: { bookId: Id; cardId: Id; notes: Note[] }) => {
  /** A note id, `new`, or null while the editor is closed. */
  const [open, setOpen] = useState<Id | 'new' | null>(null);
  const card: NoteLink = { type: 'card', id: cardId };
  const isWaiting = useNoteDraft(null, card).value !== null;
  const draft = useNoteDraft(open === 'new' ? null : open, card);
  const note = notes.find((row) => row.id === open) ?? null;
  // A note that was deleted somewhere else stays open while it holds unsaved text, and becomes a new one.
  const isOpen = open !== null && (open === 'new' || note !== null || draft.value !== null);
  return (
    <>
      <MyNotes notes={notes} isWaiting={isWaiting} onAdd={() => setOpen('new')} onOpen={setOpen} />
      {isOpen && (
        <Editor bookId={bookId} cardId={cardId} note={note} draft={draft} onClose={() => setOpen(null)} />
      )}
    </>
  );
};
