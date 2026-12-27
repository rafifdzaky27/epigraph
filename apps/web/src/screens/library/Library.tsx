import { type Book, chapterLabel, type Id, type Series } from '@epigraph/shared';
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock';
import { HourglassMediumIcon } from '@phosphor-icons/react/dist/csr/HourglassMedium';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { useChapters, useJobs, useLibrary } from '../../data';
import { paths } from '../../routes';
import {
  AddSlot,
  Button,
  CurrentBook,
  EmptyState,
  FacingBook,
  lastBook,
  Page,
  ScreenTitle,
  ServerWarnings,
  Shelf,
  SpineBook,
  StatusMessage,
  useLayout,
} from '../../ui';
import { WaitingBook } from '../add-book/WaitingBook';
import { useWorkWaits } from '../chapter-recap/shared';
import { RefusedNotice } from '../notes/RefusedTexts';
import styles from './Library.module.css';

const ShelfEntry = ({
  book,
  series,
  current,
}: {
  book: Book;
  series: Series | undefined;
  current: boolean;
}) => {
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
  const to = paths.bookHome(book.id);
  if (current) {
    return (
      <CurrentBook
        book={book}
        series={series && `${series.name}${book.seriesNumber !== null ? `, book ${book.seriesNumber}` : ''}`}
        position={position}
        to={to}
      />
    );
  }
  const reading = book.chaptersRead > 0 && book.chaptersRead < book.chaptersTotal;
  const Standing = reading ? FacingBook : SpineBook;
  return <Standing book={book} position={position} to={to} />;
};

/** The book opened last stands first, then the ones that are being read, then the others. */
const inShelfOrder = (books: Book[]): Book[] => {
  const current = books.find((book) => book.id === lastBook()) ?? books[0];
  const place = (book: Book) =>
    book === current ? 0 : book.chaptersRead > 0 && book.chaptersRead < book.chaptersTotal ? 1 : 2;
  return books.toSorted((a, b) => place(a) - place(b));
};

export const Library = () => {
  const library = useLibrary();
  const jobs = useJobs()?.jobs;
  const waits = useWorkWaits();
  const wide = useLayout() !== 'phone';
  const books = inShelfOrder(library?.books ?? []);
  const busy = new Set<Id | null>(
    jobs
      ?.filter((job) => job.state !== 'failed' && job.state !== 'done')
      .filter((job) => job.kind === 'book_images' || job.kind === 'recap')
      .map((job) => job.bookId),
  );
  const processing = books.filter((book) => busy.has(book.id));
  return (
    <Page title="Library" banner="all" column={wide ? 'full' : 'reading'}>
      <ScreenTitle>Library</ScreenTitle>
      {library && (
        <div className={styles.content}>
          <ServerWarnings />
          <RefusedNotice />
          <WaitingBook />
          {books.length === 0 ? (
            <EmptyState
              title="No books yet."
              detail="Add the EPUB of a novel and tick what you have read. Epigraph then explains the story so far, and nothing after it."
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
              {processing.length > 0 && (
                <StatusMessage icon={waits === null ? HourglassMediumIcon : ClockIcon}>
                  {waits !== null
                    ? `Some recaps are waiting to be written.${waits} You can already open your books.`
                    : processing.length === 1 && books.length === 1
                      ? 'This book is being processed. You can already open it.'
                      : `${processing.map((book) => book.title).join(', ')}: still being processed. You can already open it.`}
                </StatusMessage>
              )}
              <Shelf>
                {books.map((book, at) => (
                  <ShelfEntry
                    key={book.id}
                    book={book}
                    series={library.series.find((series) => series.id === book.seriesId)}
                    current={at === 0}
                  />
                ))}
                <AddSlot to={paths.addBook()} />
              </Shelf>
            </>
          )}
        </div>
      )}
    </Page>
  );
};
