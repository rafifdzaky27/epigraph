import { type Id, newId } from '@epigraph/shared';
import { useOps } from '../../data';
import { Button, DiscardButton, Section } from '../../ui';
import styles from './notes.module.css';

export interface KeptText {
  key: string;
  text: string | undefined;
  clear(): void;
}

/**
 * Text that was still being written when its card or mystery was hidden or deleted somewhere else. Without
 * this it would wait on the device where nobody finds it.
 */
export const KeptTexts = ({ bookId, texts }: { bookId: Id; texts: KeptText[] }) => {
  const { dispatch } = useOps();
  const kept = texts.flatMap(({ key, text, clear }) => (text?.trim() ? [{ key, clear, text }] : []));
  if (kept.length === 0) return null;
  return (
    <Section title="What you were writing" gap={12}>
      <p className={styles.help}>It is not saved yet. You can keep it as a note about the book.</p>
      {kept.map(({ key, text, clear }) => (
        <div key={key} className={styles.kept}>
          <p className="t-reading">{text}</p>
          <div className={styles.keptActions}>
            <Button
              variant="small"
              onClick={() => {
                dispatch({
                  type: 'note.add',
                  payload: {
                    noteId: newId(),
                    bookId,
                    targetType: 'book',
                    targetId: bookId,
                    text: text.trim(),
                  },
                });
                clear();
              }}
            >
              Save as note
            </Button>
            <DiscardButton typed onDiscard={clear}>
              Discard
            </DiscardButton>
          </div>
        </div>
      ))}
    </Section>
  );
};
