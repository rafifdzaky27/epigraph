import type { Book } from '@epigraph/shared';
import { Link } from 'react-router';
import { imageSource } from '../data';
import styles from './books.module.css';
import { ReadingLine } from './chapters';
import { cx } from './helpers';

export interface LibraryBookProps {
  book: Book;
  /** For example "Book 1 of The Series". */
  series?: string | undefined;
  /** For example "Chapter 9 of 15", or "Not started". */
  position: string;
  to: string;
  /** The large layout, for a library with one book on a larger window. */
  large?: boolean;
}

export const LibraryBook = ({ book, series, position, to, large }: LibraryBookProps) => (
  <Link to={to} className={cx(styles.book, large && styles.large)}>
    {book.cover ? (
      <img
        src={imageSource(book.cover, large ? 'screen' : 'thumb')}
        alt=""
        width={book.cover.width}
        height={book.cover.height}
      />
    ) : (
      <span className={styles.noCover} aria-hidden />
    )}
    <span className={styles.bookText}>
      <span className={styles.bookTitle}>{book.title}</span>
      {book.author && <span className={styles.author}>{book.author}</span>}
      {series && <span className="t-small">{series}</span>}
      <span className={styles.position}>{position}</span>
      <ReadingLine read={book.chaptersRead} total={book.chaptersTotal} label={position} />
    </span>
  </Link>
);

export interface CardTileProps {
  name: string;
  sentence: string;
  /** Without a picture the text is larger. That is a finished look, not a missing picture. */
  imageUrl?: string | undefined;
  updated?: boolean;
  to: string;
}

export const CardTile = ({ name, sentence, imageUrl, updated, to }: CardTileProps) => (
  <Link to={to} className={cx(styles.card, !imageUrl && styles.textCard)}>
    {imageUrl && <img src={imageUrl} alt="" loading="lazy" />}
    <span className={styles.cardName}>
      {name}
      {updated && (
        <span className={styles.updated}>
          <span className="visually-hidden">Updated</span>
        </span>
      )}
    </span>
    <span className={styles.sentence}>{sentence}</span>
  </Link>
);
