import { type BookUsage, type Id, SESSION_HOURS } from '@epigraph/shared';
import { useEffect, useState } from 'react';
import { useBookImport, useConnection } from '../../data';
import { shareText } from '../../ui';
import styles from './book-home.module.css';

const MODES = { low: 'Low', medium: 'Medium', high: 'High' } as const;

/** What this book has cost, for somebody who compares the modes. Only with a connection. */
export const BookUse = ({ bookId }: { bookId: Id }) => {
  const [books] = useState(useBookImport());
  const isOnline = useConnection().state === 'online';
  const [usage, setUsage] = useState<BookUsage | null>(null);
  useEffect(() => {
    let isCurrent = true;
    setUsage(null);
    if (isOnline) {
      books.usage(bookId).then(
        (answer) => isCurrent && setUsage(answer),
        // Nobody misses this line when it cannot be loaded.
        () => undefined,
      );
    }
    return () => {
      isCurrent = false;
    };
  }, [books, bookId, isOnline]);
  if (!usage) return null;
  const { mode, recaps, services } = usage;
  const used = services.filter(({ share }) => share > 0);
  return (
    <p className={`t-small ${styles.use}`}>
      {MODES[mode]} AI use.
      {used.length > 0 &&
        ` ${recaps} ${recaps === 1 ? 'recap' : 'recaps'} took ${used
          .map(({ name, share, session }) => shareText(name, share, session))
          .join(' and ')} so far. A session is ${SESSION_HOURS} hours.`}
    </p>
  );
};
