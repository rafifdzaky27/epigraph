import { type Id, type Note, newId } from '@epigraph/shared';
import { useState } from 'react';
import { useOps } from '../../data';
import { Button, ConfirmSheet, MyNotes, Sheet, TextField } from '../../ui';
import styles from './CardDetail.module.css';

interface EditorProps {
  bookId: Id;
  cardId: Id;
  /** Null for a new note. */
  note: Note | null;
  onClose(): void;
}

const Editor = ({ bookId, cardId, note, onClose }: EditorProps) => {
  const { dispatch } = useOps();
  const [text, setText] = useState(note?.text ?? '');
  const [deleting, setDeleting] = useState(false);
  const save = () => {
    const value = text.trim();
    if (note) dispatch({ type: 'note.edit', payload: { noteId: note.id, text: value } });
    else {
      dispatch({
        type: 'note.add',
        payload: { noteId: newId(), bookId, targetType: 'card', targetId: cardId, text: value },
      });
    }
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
          onChange={setText}
        />
        <Button variant="main" disabled={!text.trim()} onClick={save}>
          Save
        </Button>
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
  const note = notes.find((row) => row.id === open) ?? null;
  return (
    <>
      <MyNotes notes={notes} onAdd={() => setOpen('new')} onOpen={setOpen} />
      {(open === 'new' || note) && (
        <Editor bookId={bookId} cardId={cardId} note={note} onClose={() => setOpen(null)} />
      )}
    </>
  );
};
