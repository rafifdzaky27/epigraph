import type { CardFact, Id } from '@epigraph/shared';
import { useRecap } from '../../data';
import { paths } from '../../routes';
import { ChapterEntry, Folded, Section } from '../../ui';
import { useChapterName } from '../chapter-name';
import styles from './CardDetail.module.css';

interface EntryProps {
  chapterId: Id;
  facts: CardFact[];
  last: boolean;
}

const Entry = ({ chapterId, facts, last }: EntryProps) => {
  const chapter = useRecap(chapterId)?.chapter;
  // A card of a series also has facts from other books of it.
  const label = useChapterName(chapter);
  if (!chapter || !label) return null;
  return (
    <li>
      <ChapterEntry to={paths.chapterRecap(chapter.bookId, chapter.id)} label={label} last={last}>
        {facts.map((fact) => (
          <p key={fact.id} className={styles.fact}>
            {fact.text}
          </p>
        ))}
      </ChapterEntry>
    </li>
  );
};

const RECENT_CHAPTERS = 3;

interface TimelineProps {
  cardId: Id;
  facts: CardFact[];
}

/** What each chapter added, the newest first. The older ones wait behind a control. */
export const Timeline = ({ cardId, facts }: TimelineProps) => {
  const chapters = new Map<Id, CardFact[]>();
  // Facts come in reading order.
  for (const fact of [...facts].reverse()) {
    chapters.set(fact.chapterId, [fact, ...(chapters.get(fact.chapterId) ?? [])]);
  }
  if (chapters.size === 0) return null;
  const list = (entries: [Id, CardFact[]][]) => (
    <ol>
      {entries.map(([chapterId, added], index) => (
        <Entry key={chapterId} chapterId={chapterId} facts={added} last={index === entries.length - 1} />
      ))}
    </ol>
  );
  const recent = [...chapters].slice(0, RECENT_CHAPTERS);
  const earlier = [...chapters].slice(RECENT_CHAPTERS);
  return (
    <Section title="What happened so far?" gap={4}>
      {list(recent)}
      {earlier.length > 0 && (
        <Folded
          id={`${cardId}:chapters`}
          label={`${earlier.length} earlier ${earlier.length === 1 ? 'chapter' : 'chapters'}`}
        >
          {list(earlier)}
        </Folded>
      )}
    </Section>
  );
};
