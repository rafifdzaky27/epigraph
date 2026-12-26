import { type Book, type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import { useParams } from 'react-router';
import { useBook } from '../data';

/** "Chapter 12", or "Book 1, Chapter 12" for a chapter of another book than the one on the screen. */
export const chapterName = (
  chapter: Chapter,
  bookId: Id | undefined,
  book: Pick<Book, 'title' | 'seriesNumber'> | null | undefined,
): string => {
  const label = chapterLabel(chapter);
  if (!bookId || chapter.bookId === bookId || !book) return label;
  return `${book.seriesNumber === null ? book.title : `Book ${book.seriesNumber}`}, ${label}`;
};

/** Every book of a series counts its chapters from one, so a chapter of another book says which book it is. */
export const useChapterName = (chapter: Chapter | null | undefined): string | null => {
  const { bookId } = useParams();
  const book = useBook(chapter?.bookId ?? '');
  return chapter ? chapterName(chapter, bookId, book) : null;
};
