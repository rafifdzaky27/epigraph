import { type Chapter, chapterLabel, type Id, inReadingOrder, nextToRead } from '@epigraph/shared';
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { Link } from 'react-router';
import { paths } from '../../routes';
import styles from './chapter-recap.module.css';

interface NeighboursProps {
  bookId: Id;
  chapterId: Id;
  chapters: readonly Chapter[];
}

/** The end of a recap leads to the chapter before and after it, at most to the next one to read. */
export const Neighbours = ({ bookId, chapterId, chapters }: NeighboursProps) => {
  const list = inReadingOrder(chapters);
  const at = list.findIndex((chapter) => chapter.id === chapterId);
  if (at < 0) return null;
  const previous = list[at - 1];
  const following = list[at + 1];
  const limit = nextToRead(chapters);
  const next = following && (!limit || following.ord <= limit.ord) ? following : undefined;
  if (!previous && !next) return null;
  return (
    <nav aria-label="Previous and next chapter" className={styles.neighbours}>
      {previous && (
        <Link to={paths.chapterRecap(bookId, previous.id)}>
          <ArrowLeftIcon size={18} weight="bold" aria-hidden />
          <span>
            <span className="t-small">Previous</span>
            <span className={styles.neighbour}>{chapterLabel(previous)}</span>
          </span>
        </Link>
      )}
      {next && (
        <Link to={paths.chapterRecap(bookId, next.id)} className={styles.next}>
          <span>
            <span className="t-small">{next.read ? 'Next' : 'Next, not read yet'}</span>
            <span className={styles.neighbour}>{chapterLabel(next)}</span>
          </span>
          <ArrowRightIcon size={18} weight="bold" aria-hidden />
        </Link>
      )}
    </nav>
  );
};
