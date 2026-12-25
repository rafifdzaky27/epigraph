import { type Chapter, chapterLabel, chaptersUpTo, type Id, skippedChapters } from '@epigraph/shared';
import { ChecksIcon } from '@phosphor-icons/react/dist/csr/Checks';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useBook, useChapters, useJobs, useOps, useRevealTitle } from '../../data';
import { paths } from '../../routes';
import {
  ActionSheet,
  Button,
  ChapterRow,
  ConfirmSheet,
  cx,
  EmptyState,
  Page,
  PartHead,
  ScreenTitle,
  SkeletonLines,
  StatusMessage,
  useIsWide,
} from '../../ui';
import styles from './Chapters.module.css';
import { currentGroup, type Group, groupChapters, groupName, groupRange } from './groups';

/** What waits for an answer in a sheet. */
type Asking =
  | { kind: 'row'; chapter: Chapter }
  | { kind: 'untick'; chapters: Chapter[] }
  | { kind: 'upTo'; chapter: Chapter; count: number }
  | { kind: 'title'; chapter: Chapter };

const counted = (n: number) => `${n} chapter${n === 1 ? '' : 's'}`;

export const Chapters = () => {
  const bookId = useParams().bookId as Id;
  const book = useBook(bookId);
  const chapters = useChapters(bookId);
  const jobs = useJobs();
  const { dispatch } = useOps();
  const revealTitle = useRevealTitle();
  const wide = useIsWide();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [picking, setPicking] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (book === null) {
    return (
      <Page title="Chapters">
        <ScreenTitle>Chapters</ScreenTitle>
        <div className={styles.content}>
          <EmptyState
            title="This book is not in your library."
            action={
              <Button variant="outline" to={paths.library()}>
                Open library
              </Button>
            }
          />
        </div>
      </Page>
    );
  }

  const list = chapters ?? [];
  const groups = groupChapters(list);
  const current = currentGroup(groups) ?? groups.find((group) => group.type === 'part') ?? groups[0];
  const skipped = new Set(skippedChapters(list).map((chapter) => chapter.id));
  const lastPart = groups.findLast((group) => group.type === 'part')?.key;
  const selected = groups.find((group) => group.key === chosen) ?? current;

  const attempt = async (action: () => Promise<unknown>, failure: string) => {
    setProblem(null);
    try {
      await action();
    } catch {
      setProblem(failure);
    }
  };

  const tick = (ids: Id[]) => dispatch({ type: 'read.tick', payload: { bookId, chapterIds: ids } });

  const pick = (chapter: Chapter) => {
    const count = chaptersUpTo(list, chapter.id).length;
    if (count > 0) setAsking({ kind: 'upTo', chapter, count });
    else setPicking(false);
  };

  const toggle = (chapter: Chapter) => {
    if (picking) pick(chapter);
    else if (chapter.read) setAsking({ kind: 'untick', chapters: [chapter] });
    else tick([chapter.id]);
  };

  const row = (chapter: Chapter) => (
    <li key={chapter.id}>
      <ChapterRow
        chapter={chapter}
        skipped={skipped.has(chapter.id)}
        onToggle={() => toggle(chapter)}
        onMore={() => (picking ? pick(chapter) : setAsking({ kind: 'row', chapter }))}
        recapTo={picking ? undefined : paths.chapterRecap(bookId, chapter.id)}
        onShowTitle={picking ? undefined : () => setAsking({ kind: 'title', chapter })}
        onRetry={
          !picking && chapter.recapJobId && jobs
            ? () =>
                attempt(
                  () => jobs.retry(chapter.recapJobId as Id),
                  'The recap could not be started again. Check your connection.',
                )
            : undefined
        }
      />
    </li>
  );

  const head = (group: Group<Chapter>, open: boolean, onToggleOpen: () => void) => {
    const title = groupName(group);
    const partTitle = group.type === 'part' && group.chapters.find((c) => c.partTitle)?.partTitle;
    const unread = group.chapters.filter((chapter) => !chapter.read);
    return (
      <PartHead
        title={partTitle ? `${title}, ${partTitle}` : title}
        range={groupRange(group, { current: group === current, last: group.key === lastPart })}
        open={open}
        ticked={unread.length === 0}
        onToggleOpen={onToggleOpen}
        onToggleTick={() => {
          const newest = group.chapters.at(-1);
          if (picking && newest) pick(newest);
          else if (unread.length > 0) tick(unread.map((chapter) => chapter.id));
          else setAsking({ kind: 'untick', chapters: group.chapters });
        }}
      />
    );
  };

  const pickButton = !picking && list.length > 0 && (
    <Button variant="outline" icon={ChecksIcon} onClick={() => setPicking(true)}>
      Tick up to a chapter
    </Button>
  );

  const notices = (
    <>
      {picking && (
        <StatusMessage icon={ChecksIcon} secondary={{ label: 'Cancel', onClick: () => setPicking(false) }}>
          Choose the last chapter you have read.
        </StatusMessage>
      )}
      {problem && <StatusMessage icon={WarningCircleIcon}>{problem}</StatusMessage>}
    </>
  );

  const listColumn = wide && list.length > 0 && (
    <>
      <p className={cx('t-heading', styles.listTitle)}>Parts</p>
      <ul>
        {groups.map((group) => {
          const range = groupRange(group, { current: group === current, last: group.key === lastPart });
          return (
            <li key={group.key}>
              <button
                type="button"
                className={styles.listItem}
                aria-current={group === selected ? 'true' : undefined}
                onClick={() => setChosen(group.key)}
              >
                <span className={styles.listName}>{groupName(group)}</span>
                {range && <span className="t-small">{range}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );

  return (
    <Page
      title="Chapters"
      banner="all"
      {...(listColumn && { list: listColumn, listLabel: 'Parts', column: 'left' as const })}
    >
      <ScreenTitle>Chapters</ScreenTitle>
      <div className={styles.content}>
        {pickButton && <div className={styles.pick}>{pickButton}</div>}
        {notices}
        {chapters?.length === 0 && (
          <>
            <EmptyState title="The chapters are not on this device yet." />
            <SkeletonLines />
          </>
        )}
        {wide && selected ? (
          <div className={styles.detail}>
            {selected.type !== 'single' && head(selected, true, () => undefined)}
            <ul
              className={styles.columns}
              style={{ '--rows': Math.ceil(selected.chapters.length / 2) } as React.CSSProperties}
            >
              {selected.chapters.map(row)}
            </ul>
          </div>
        ) : (
          <ul>
            {groups.map((group) => {
              if (group.type === 'single') return group.chapters.map(row);
              const open = toggled[group.key] ?? group === current;
              return (
                <li key={group.key}>
                  {head(group, open, () => setToggled({ ...toggled, [group.key]: !open }))}
                  {open && <ul>{group.chapters.map(row)}</ul>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {asking?.kind === 'row' && (
        <ActionSheet
          open
          onClose={() => setAsking(null)}
          title={
            asking.chapter.title
              ? `${chapterLabel(asking.chapter)}, ${asking.chapter.title}`
              : chapterLabel(asking.chapter)
          }
          actions={[
            asking.chapter.read
              ? {
                  icon: XIcon,
                  label: 'Untick this chapter',
                  onSelect: () => setAsking({ kind: 'untick', chapters: [asking.chapter] }),
                }
              : { icon: ChecksIcon, label: 'Tick this chapter', onSelect: () => tick([asking.chapter.id]) },
            ...(chaptersUpTo(list, asking.chapter.id).length > 0
              ? [
                  {
                    icon: ChecksIcon,
                    label: 'Tick everything up to here',
                    onSelect: () =>
                      dispatch({
                        type: 'read.tick_up_to',
                        payload: { bookId, chapterId: asking.chapter.id },
                      }),
                  },
                ]
              : []),
          ]}
        />
      )}
      {asking?.kind === 'untick' && (
        <ConfirmSheet
          open
          title={
            asking.chapters.length === 1
              ? `Untick ${chapterLabel(asking.chapters[0] as Chapter)}?`
              : `Untick ${counted(asking.chapters.length)}?`
          }
          text="What came from there stays hidden until you tick it again. Your notes are kept."
          safeLabel="Keep ticked"
          revealLabel="Untick"
          onSafe={() => setAsking(null)}
          onReveal={() => {
            dispatch({
              type: 'read.untick',
              payload: { bookId, chapterIds: asking.chapters.map((chapter) => chapter.id) },
            });
            setAsking(null);
          }}
        />
      )}
      {asking?.kind === 'upTo' && (
        <ConfirmSheet
          open
          title={`Tick up to ${chapterLabel(asking.chapter)}?`}
          text={`This marks ${counted(asking.count)} as read.`}
          safeLabel="Cancel"
          revealLabel="Tick"
          onSafe={() => setAsking(null)}
          onReveal={() => {
            dispatch({ type: 'read.tick_up_to', payload: { bookId, chapterId: asking.chapter.id } });
            setAsking(null);
            setPicking(false);
          }}
        />
      )}
      {asking?.kind === 'title' && (
        <ConfirmSheet
          open
          title={`Show the title of ${chapterLabel(asking.chapter)}?`}
          text="You have not read it yet, so it may contain a spoiler."
          revealLabel="Show"
          onSafe={() => setAsking(null)}
          onReveal={() => {
            setAsking(null);
            void attempt(
              () => revealTitle(asking.chapter.id),
              'The title could not be loaded. Check your connection.',
            );
          }}
        />
      )}
    </Page>
  );
};
