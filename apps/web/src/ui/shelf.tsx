import type { Book } from '@epigraph/shared';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import { imageSource } from '../data';
import { clothColours } from '../theme/palette';
import { ReadingLine } from './chapters';
import { cx } from './helpers';
import styles from './shelf.module.css';

/** The boards repeat behind the list, one for each row, so books may wrap at any width. */
export const Shelf = ({ children }: { children: ReactNode }) => <ul className={styles.shelf}>{children}</ul>;

interface ShelfBookProps {
  book: Book;
  /** For example "Chapter 9 of 15", or "Not started". */
  position: string;
  to: string;
}

const clothOf = (book: Book): CSSProperties => {
  const { cloth, ink } = clothColours(book.palette, book.id);
  return { '--cloth': cloth, '--ink': ink } as CSSProperties;
};

/** The picture from the file, or a cloth cover with the title when there is none. */
const Cover = ({ book, large }: { book: Book; large?: boolean }) =>
  book.cover ? (
    <span className={styles.cover}>
      <img
        src={imageSource(book.cover, large ? 'screen' : 'thumb')}
        alt=""
        width={book.cover.width}
        height={book.cover.height}
      />
    </span>
  ) : (
    <span className={cx(styles.cover, styles.clothCover)} style={clothOf(book)} aria-hidden>
      <span>{book.title}</span>
      {book.author && <span className={styles.clothAuthor}>{book.author}</span>}
    </span>
  );

/** The book opened last, with its details beside it. */
export const CurrentBook = ({
  book,
  series,
  position,
  to,
}: ShelfBookProps & { series?: string | undefined }) => (
  <li className={styles.current}>
    <Link to={to} className={styles.currentLink}>
      <Cover book={book} large />
      <span className={styles.details}>
        <span className={styles.title}>{book.title}</span>
        {book.author && <span className={styles.author}>{book.author}</span>}
        {series && <span className="t-small">{series}</span>}
        <span className={styles.position}>{position}</span>
        <ReadingLine read={book.chaptersRead} total={book.chaptersTotal} label={position} />
      </span>
    </Link>
  </li>
);

const Spoken = ({ book, position }: { book: Book; position: string }) => (
  <span className="visually-hidden">
    {[book.title, book.author, position].filter((part) => part !== null).join(', ')}
  </span>
);

/** Another book that is being read. It faces the reader. */
export const FacingBook = ({ book, position, to }: ShelfBookProps) => (
  <li className={styles.facing}>
    <Link to={to}>
      <Cover book={book} />
      <Spoken book={book} position={position} />
    </Link>
  </li>
);

/** Books of one shelf differ a little in height. The same book always has the same height. */
const heightOf = (id: string): number => {
  let sum = 0;
  for (const letter of id) sum = (sum * 31 + letter.charCodeAt(0)) % 997;
  return 79 + (sum % 14);
};

/**
 * A book that is finished or not started. It shows a photo of its real spine. Without one it gets the title on the
 * colours of its cover, and then longer books are thicker.
 */
export const SpineBook = ({ book, position, to }: ShelfBookProps) => {
  if (book.spine) {
    const { width, height } = book.spine;
    return (
      <li className={styles.standing}>
        <Link
          to={to}
          className={cx(styles.spine, styles.realSpine)}
          style={{ height: `${heightOf(book.id)}%`, aspectRatio: `${width} / ${height}` }}
        >
          <img
            className={styles.photo}
            src={imageSource(book.spine, 'screen')}
            alt=""
            width={width}
            height={height}
          />
          <Spoken book={book} position={position} />
        </Link>
      </li>
    );
  }
  const style = {
    ...clothOf(book),
    '--thickness': `${Math.min(62, 44 + Math.round(book.chaptersTotal / 5))}px`,
    '--letters': book.title.length > 22 ? book.title.length * 0.6 : Math.max(8, book.title.length),
    height: `${heightOf(book.id)}%`,
  } as CSSProperties;
  return (
    <li className={styles.standing}>
      <Link to={to} className={cx(styles.spine, book.cover && styles.coverSpine)} style={style}>
        {book.cover && (
          <img
            className={styles.coverEdge}
            src={imageSource(book.cover, 'thumb')}
            alt=""
            width={book.cover.width}
            height={book.cover.height}
          />
        )}
        <span className={cx(styles.spineTitle, book.cover && styles.onCover)} aria-hidden>
          {book.title}
        </span>
        <Spoken book={book} position={position} />
      </Link>
    </li>
  );
};

/** The free place at the end of the shelf. */
export const AddSlot = ({ to }: { to: string }) => (
  <li className={styles.standing}>
    <Link to={to} className={styles.slot}>
      <PlusIcon size={22} weight="bold" aria-hidden />
      Add book
    </Link>
  </li>
);
