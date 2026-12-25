import { type Chapter, chapterLabel, type Id, inReadingOrder, nextToRead, partLabel } from '@epigraph/shared';
import { paths } from '../../routes';
import { chapterLines, ListItem, TextLink } from '../../ui';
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
  const groups: Chapter[][] = [];
  for (const chapter of shown) {
    const group = groups.at(-1);
    if (group?.[0]?.part === chapter.part) group.push(chapter);
    else groups.push([chapter]);
  }
  return (
    <nav aria-label="Chapters" className={styles.list}>
      <TextLink to={paths.chapters(bookId)}>All chapters</TextLink>
      {groups.map((group) => {
        const [first] = group;
        if (!first) return null;
        return (
          <section key={first.id}>
            {first.part !== null && <h2 className="t-row">{first.partTitle ?? partLabel(first.part)}</h2>}
            {group.map((chapter) => {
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
