import { type CardFact, chapterLabel, type Id } from '@epigraph/shared';
import { useBook, useRecap } from '../../data';
import { paths } from '../../routes';
import { ChapterEntry, Section } from '../../ui';
import styles from './CardDetail.module.css';

interface EntryProps {
  bookId: Id;
  chapterId: Id;
  facts: CardFact[];
  last: boolean;
}

const Entry = ({ bookId, chapterId, facts, last }: EntryProps) => {
  const chapter = useRecap(chapterId)?.chapter;
  const book = useBook(chapter?.bookId ?? '');
  if (!chapter) return null;
  // A card of a series also has facts from other books of it.
  const other = chapter.bookId !== bookId && book ? `, ${book.title}` : '';
  return (
    <li>
      <ChapterEntry
        to={paths.chapterRecap(chapter.bookId, chapter.id)}
        label={`${chapterLabel(chapter)}${other}`}
        last={last}
      >
        {facts.map((fact) => (
          <p key={fact.id} className={styles.fact}>
            {fact.text}
          </p>
        ))}
      </ChapterEntry>
    </li>
  );
};

/** What each chapter added, the newest first. */
export const Timeline = ({ bookId, facts }: { bookId: Id; facts: CardFact[] }) => {
  const chapters = new Map<Id, CardFact[]>();
  // Facts come in reading order.
  for (const fact of [...facts].reverse()) {
    chapters.set(fact.chapterId, [fact, ...(chapters.get(fact.chapterId) ?? [])]);
  }
  return (
    <Section title="By chapter" gap={4}>
      <ol>
        {[...chapters].map(([chapterId, entries], index) => (
          <Entry
            key={chapterId}
            bookId={bookId}
            chapterId={chapterId}
            facts={entries}
            last={index === chapters.size - 1}
          />
        ))}
      </ol>
    </Section>
  );
};
