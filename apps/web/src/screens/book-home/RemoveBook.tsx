import type { Book } from '@epigraph/shared';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useBookImport } from '../../data';
import { paths } from '../../routes';
import { Button, ConfirmSheet, forgetBook, StatusMessage } from '../../ui';
import { problemText } from '../settings/problem';
import styles from './book-home.module.css';
import { ChangeSeries } from './ChangeSeries';

/** At the very end of Home, because it is needed rarely and takes a lot away. */
export const RemoveBook = ({ book }: { book: Book }) => {
  const books = useBookImport();
  const navigate = useNavigate();
  const [state, setState] = useState<'idle' | 'asking' | 'removing'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async () => {
    setState('removing');
    setProblem(null);
    try {
      await books.remove(book.id);
      forgetBook(book.id);
      navigate(paths.library(), { replace: true });
    } catch (error) {
      setProblem(problemText(error));
      setState('idle');
    }
  };
  return (
    <div className={styles.remove}>
      <ChangeSeries book={book} />
      {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
      <Button
        variant="outline"
        icon={TrashIcon}
        disabled={state === 'removing'}
        onClick={() => setState('asking')}
      >
        {state === 'removing' ? 'Removing' : 'Remove book'}
      </Button>
      <ConfirmSheet
        open={state === 'asking'}
        title={`Remove ${book.title}?`}
        text={`Its ticks, recaps, cards, mysteries, notes and questions disappear on all your devices. If you add the file again, it starts from the beginning.${book.seriesId ? ' What this book told about people who come back in the series goes too.' : ''}`}
        safeLabel="Keep book"
        revealLabel="Remove"
        onSafe={() => setState('idle')}
        onReveal={() => void remove()}
      />
    </div>
  );
};
