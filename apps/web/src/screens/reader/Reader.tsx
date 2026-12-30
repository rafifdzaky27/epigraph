import type { ErrorCode, Id } from '@epigraph/shared';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { WifiSlashIcon } from '@phosphor-icons/react/dist/csr/WifiSlash';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { localPlace, useBook, useBookText, useChapters, useConnection, usePlace } from '../../data';
import { paths } from '../../routes';
import { Page, SkeletonLines, StatusMessage } from '../../ui';
import { Reading } from './Reading';
import { startOf } from './start';

const reasonOf = (error: ErrorCode, isOffline: boolean): string => {
  if (isOffline)
    return 'No connection. This book is not on this device yet. Open it once while you are online.';
  if (error === 'not_found') return 'The text of this book is not on the server.';
  return 'The book could not be opened.';
};

/** The book itself. */
export const Reader = () => {
  const { bookId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const book = useBook(bookId);
  const chapters = useChapters(bookId);
  const { text, error, retry } = useBookText(bookId);
  const place = usePlace(bookId);
  const { state } = useConnection();
  const asked = params.get('chapter');
  /** Decided once. What another device reports later only leads to a question. */
  const [start, setStart] = useState<{ bookId: Id } & NonNullable<ReturnType<typeof startOf>>>();
  const isReady = text && chapters?.length && place !== undefined;
  if (isReady && start?.bookId !== bookId) {
    const found = startOf({ text, chapters, asked, local: localPlace(bookId), place });
    if (found) setStart({ bookId, ...found });
  }
  // The address names the chapter for one visit. A reload goes on where the reader is by then.
  useEffect(() => {
    if (start && asked !== null) setParams({}, { replace: true });
  }, [start, asked, setParams]);

  if (text && chapters && start?.bookId === bookId) {
    return (
      <Reading
        key={bookId}
        bookId={bookId}
        title={book?.title ?? 'Book'}
        text={text}
        rows={chapters}
        start={start.goal}
        further={start.further}
      />
    );
  }
  const isMissing = book === null || (text && chapters?.length === 0);
  return (
    <Page title={book?.title ?? 'Book'} back={{ label: 'Home', to: paths.bookHome(bookId) }} banner="none">
      {error || isMissing ? (
        <StatusMessage
          icon={state === 'online' ? WarningCircleIcon : WifiSlashIcon}
          primary={
            isMissing
              ? { label: 'Open library', to: paths.library() }
              : { label: 'Try again', onClick: retry }
          }
        >
          {isMissing
            ? 'This book is not in your library.'
            : reasonOf(error ?? 'internal', state !== 'online')}
        </StatusMessage>
      ) : (
        <div role="status" aria-label="Opening the book">
          <SkeletonLines />
        </div>
      )}
    </Page>
  );
};
