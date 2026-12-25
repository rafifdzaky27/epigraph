import type { Book, BookDraft } from '@epigraph/shared';
import { imageSource } from '../../data';
import { cx } from '../../ui';
import styles from './AddBook.module.css';

export const BookRow = ({ book }: { book: Pick<Book | BookDraft, 'title' | 'author' | 'cover'> }) => (
  <div className={styles.bookRow}>
    {book.cover ? (
      <img src={imageSource(book.cover, 'thumb')} alt="" />
    ) : (
      <span className={styles.noCover} aria-hidden />
    )}
    <div>
      <p className="t-name">{book.title}</p>
      {book.author && <p className={cx('t-body', styles.author)}>{book.author}</p>}
    </div>
  </div>
);
