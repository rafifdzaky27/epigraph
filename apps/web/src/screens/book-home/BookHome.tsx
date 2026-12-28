import { useParams } from 'react-router';
import { imageSource, useBook, useChapters, useConnection } from '../../data';
import { paths } from '../../routes';
import {
  Button,
  ConnectionBanner,
  EmptyState,
  FadingPicture,
  Page,
  ScreenTitle,
  ServerWarnings,
  SkeletonLines,
  useIsWide,
} from '../../ui';
import { RefusedNotice } from '../notes/RefusedTexts';
import { BookBlock } from './BookBlock';
import { BookUse } from './BookUse';
import styles from './book-home.module.css';
import { RemoveBook } from './RemoveBook';
import { Sections } from './Sections';

export const BookHome = () => {
  const { bookId = '' } = useParams();
  const book = useBook(bookId);
  const chapters = useChapters(bookId);
  const { syncing, state } = useConnection();
  const wide = useIsWide();
  const picture = book?.hero && (
    <FadingPicture src={imageSource(book.hero, 'screen')} alt="" variant="home" focus="44% 50%" />
  );
  // A new book reaches the device before its chapters do.
  const arriving = book && chapters?.length === 0 && book.chaptersTotal > 0;
  return (
    <Page
      title={book?.title ?? 'Book'}
      banner="none"
      behind={wide && picture}
      column={wide && book ? 'full' : 'reading'}
    >
      {!wide && picture}
      {book && (
        <div className={styles.home}>
          <BookBlock book={book} chapters={chapters ?? []} />
          <div className={styles.sections}>
            <div className={styles.banner}>
              <ConnectionBanner withAi />
              <ServerWarnings />
              <RefusedNotice />
            </div>
            {arriving ? (
              <div className={styles.arriving}>
                <SkeletonLines />
              </div>
            ) : (
              chapters && <Sections bookId={book.id} chapters={chapters} />
            )}
            <BookUse bookId={book.id} />
            <RemoveBook book={book} />
          </div>
        </div>
      )}
      {book === null &&
        (syncing ? (
          <SkeletonLines />
        ) : (
          <>
            <ConnectionBanner />
            <ScreenTitle>Book</ScreenTitle>
            <div className={styles.missing}>
              <EmptyState
                title={state === 'online' ? 'This book does not exist.' : 'This book is not on this device.'}
                action={
                  <Button variant="outline" to={paths.library()}>
                    Open library
                  </Button>
                }
              />
            </div>
          </>
        ))}
    </Page>
  );
};
