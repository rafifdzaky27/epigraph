import { type Book, chapterLabel, type Id, type Series } from '@epigraph/shared';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { useChapters, useJobs, useLibrary } from '../../data';
import { paths } from '../../routes';
import { Button, cx, EmptyState, LibraryBook, Page, ScreenTitle, StatusMessage, useLayout } from '../../ui';
import { RefusedNotice } from '../notes/RefusedTexts';
import styles from './Library.module.css';

const BookEntry = ({ book, series, large }: { book: Book; series: Series | undefined; large: boolean }) => {
  const chapters = useChapters(book.id);
  const reached = chapters?.find((chapter) => chapter.id === book.furthestChapterId);
  const last = chapters?.findLast((chapter) => chapter.kind === 'chapter')?.number;
  const position =
    book.chaptersRead === 0
      ? 'Not started'
      : reached
        ? reached.kind === 'chapter' && last
          ? `Chapter ${reached.number} of ${last}`
          : chapterLabel(reached)
        : `${book.chaptersRead} of ${book.chaptersTotal} read`;
  return (
    <LibraryBook
      book={book}
      series={series && `${series.name}${book.seriesNumber ? `, book ${book.seriesNumber}` : ''}`}
      position={position}
      large={large}
      to={paths.bookHome(book.id)}
    />
  );
};

export const Library = () => {
  const library = useLibrary();
  const jobs = useJobs()?.jobs;
  const wide = useLayout() !== 'phone';
  const books = library?.books ?? [];
  const busy = new Set<Id | null>(
    jobs
      ?.filter((job) => job.state !== 'failed' && job.state !== 'done')
      .filter((job) => job.kind === 'book_images' || job.kind === 'recap')
      .map((job) => job.bookId),
  );
  const processing = books.filter((book) => busy.has(book.id));
  return (
    <Page title="Library" column={wide ? 'full' : 'reading'}>
      <ScreenTitle>Library</ScreenTitle>
      {library && (
        <div className={styles.content}>
          <RefusedNotice />
          {books.length === 0 ? (
            <EmptyState
              title="No books yet."
              detail="Add an EPUB. Epigraph finds its chapters and pictures."
              action={
                <div className={styles.add}>
                  <Button variant="main" icon={PlusIcon} to={paths.addBook()}>
                    Add book
                  </Button>
                </div>
              }
            />
          ) : (
            <>
              <ul className={cx(books.length > 1 && styles.grid)}>
                {books.map((book) => (
                  <li key={book.id}>
                    <BookEntry
                      book={book}
                      series={library.series.find((series) => series.id === book.seriesId)}
                      large={wide && books.length === 1}
                    />
                  </li>
                ))}
              </ul>
              {processing.length > 0 && (
                <StatusMessage icon={HourglassMediumIcon}>
                  {processing.length === 1 && books.length === 1
                    ? 'This book is being processed. You can already open it.'
                    : `${processing.map((book) => book.title).join(', ')}: still being processed. You can already open it.`}
                </StatusMessage>
              )}
              <div className={styles.add}>
                <Button variant="outline" icon={PlusIcon} fullWidth to={paths.addBook()}>
                  Add book
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Page>
  );
};
