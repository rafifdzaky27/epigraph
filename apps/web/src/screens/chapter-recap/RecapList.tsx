import { type Chapter, chapterLabel, type Id, inReadingOrder, nextToRead } from '@epigraph/shared';
import { paths } from '../../routes';
import { chapterLines, ListItem, TextLink } from '../../ui';
import { groupChapters, groupName } from '../chapters/groups';
import styles from './chapter-recap.module.css';

interface RecapListProps {
  bookId: Id;
  chapterId: Id;
  chapters: readonly Chapter[];
}

/** The list column: the next chapter to read, then everything before it, newest first and by part. */
export const RecapList = ({ bookId, chapterId, chapters }: RecapListProps) => {
  const next = nextToRead(chapters);
  const shown = inReadingOrder(chapters)
    .filter((chapter) => !next || chapter.ord <= next.ord)
    .reverse();
  // The same groups as in Chapters. Interludes inside a part interrupt it here, because the order counts.
  const groupOf = new Map(
    groupChapters(chapters).flatMap((group) => group.chapters.map((chapter) => [chapter.id, group] as const)),
  );
  const runs: { heading: string | null; chapters: Chapter[] }[] = [];
  let last: unknown;
  for (const chapter of shown) {
    const group = groupOf.get(chapter.id);
    if (group && group !== last) {
      const partTitle = group.chapters.find((entry) => entry.partTitle)?.partTitle;
      const heading = group.type === 'part' && partTitle ? partTitle : groupName(group);
      runs.push({ heading: group.type === 'single' ? null : heading, chapters: [] });
    }
    last = group;
    runs.at(-1)?.chapters.push(chapter);
  }
  return (
    <nav aria-label="Chapters" className={styles.list}>
      <TextLink to={paths.chapters(bookId)}>All chapters</TextLink>
      {runs.map(({ heading, chapters: run }) => {
        const [first] = run;
        if (!first) return null;
        return (
          <section key={first.id}>
            {heading && <h2 className="t-row">{heading}</h2>}
            {run.map((chapter) => {
              const isNext = chapter.id === next?.id;
              const { title, line } = chapterLines(chapter, !chapter.read && !isNext);
              return (
                <ListItem
                  key={chapter.id}
                  title={isNext ? chapterLabel(chapter) : title}
                  detail={isNext ? 'Not read yet' : line}
                  current={chapter.id === chapterId}
                  to={paths.chapterRecap(bookId, chapter.id)}
                />
              );
            })}
          </section>
        );
      })}
    </nav>
  );
};
