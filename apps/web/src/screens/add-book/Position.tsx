import { chapterLabel, type DraftChapter, furthestRead, type Id, skippedChapters } from '@epigraph/shared';
import { useState } from 'react';
import { ChapterRow, ConfirmSheet, PartHead, QuietLine } from '../../ui';
import { currentGroup, groupChapters, groupName, groupRange } from '../chapters/groups';
import styles from './AddBook.module.css';
import { toggleTick } from './draft';

/** From here on it is worth saying how long the work takes. A recap with its check takes up to a minute. */
const MANY_CHAPTERS = 10;

export const Position = ({
  chapters,
  titled,
  ticked,
  onChange,
  onShowTitle,
}: {
  /** The chapters of the story, as the file has them, with only the titles the reader asked for. */
  chapters: readonly DraftChapter[];
  /** The same chapters with the titles of the ticked ones. */
  titled: readonly DraftChapter[];
  ticked: ReadonlySet<Id>;
  onChange(ticked: Set<Id>): void;
  onShowTitle(id: Id): void;
}) => {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<DraftChapter | null>(null);
  const answered = new Map(titled.map((chapter) => [chapter.id, chapter]));
  const list = chapters.map((chapter) => {
    const read = ticked.has(chapter.id);
    const source = (read && answered.get(chapter.id)) || chapter;
    return { ...source, ...{ kind: chapter.kind, number: chapter.number }, read };
  });
  const groups = groupChapters(list);
  const current = currentGroup(groups);
  const lastPart = groups.findLast((group) => group.type === 'part')?.key;
  const skipped = new Set(skippedChapters(list).map((chapter) => chapter.id));

  const row = (chapter: (typeof list)[number]) => (
    <li key={chapter.id}>
      <ChapterRow
        chapter={chapter}
        skipped={skipped.has(chapter.id)}
        onToggle={() => onChange(toggleTick(chapters, ticked, chapter.id))}
        onShowTitle={() => setAsking(chapter)}
      />
    </li>
  );

  return (
    <>
      <h2 className="t-reading">Where are you now?</h2>
      <p className="t-body">
        {furthestRead(list) || !chapters.some((chapter) => chapter.titleHidden)
          ? 'Tick your last chapter. Everything above it is ticked too. Only ticked chapters are used, so nothing is spoiled.'
          : 'Tick your last chapter. Everything above it is ticked too. Only ticked chapters are used, so nothing is spoiled. Titles appear once a chapter is ticked.'}
      </p>
      {ticked.size > 0 && (
        <QuietLine action={{ label: 'Untick all', onClick: () => onChange(new Set()) }}>
          {ticked.size} ticked
        </QuietLine>
      )}
      {ticked.size >= MANY_CHAPTERS && (
        <p className="t-small">
          The recaps take about {ticked.size} minutes. Pictures follow in parts over the next day, so that
          your AI limit is not used up.
        </p>
      )}
      <ul className={styles.chapters}>
        {groups.map((group) => {
          if (group.type === 'single') return group.chapters.map(row);
          const open = toggled[group.key] ?? group === current;
          const title = groupName(group);
          const partTitle = group.type === 'part' && group.chapters.find((c) => c.partTitle)?.partTitle;
          const all = group.chapters.every((chapter) => chapter.read);
          return (
            <li key={group.key}>
              <PartHead
                title={partTitle ? `${title}, ${partTitle}` : title}
                range={groupRange(group, { current: group === current, last: group.key === lastPart })}
                open={open}
                ticked={all}
                onToggleOpen={() => setToggled({ ...toggled, [group.key]: !open })}
                onToggleTick={() => {
                  const last = group.chapters.at(-1);
                  if (all) {
                    const next = new Set(ticked);
                    for (const chapter of group.chapters) next.delete(chapter.id);
                    onChange(next);
                  } else if (last) {
                    // Ticking a part is ticking its last chapter, plus the gaps inside it.
                    const next = ticked.has(last.id)
                      ? new Set(ticked)
                      : toggleTick(chapters, ticked, last.id);
                    for (const chapter of group.chapters) next.add(chapter.id);
                    onChange(next);
                  }
                }}
              />
              {open && <ul>{group.chapters.map(row)}</ul>}
            </li>
          );
        })}
      </ul>
      {asking && (
        <ConfirmSheet
          open
          title={`Show the title of ${chapterLabel(asking)}?`}
          text="You have not read it yet, so it may contain a spoiler."
          revealLabel="Show"
          onSafe={() => setAsking(null)}
          onReveal={() => {
            onShowTitle(asking.id);
            setAsking(null);
          }}
        />
      )}
    </>
  );
};
