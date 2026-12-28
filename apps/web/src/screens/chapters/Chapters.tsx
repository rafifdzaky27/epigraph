import {
  type Chapter,
  chapterLabel,
  chaptersUpTo,
  furthestRead,
  type Id,
  inReadingOrder,
  skippedChapters,
} from '@epigraph/shared';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ChecksIcon } from '@phosphor-icons/react/dist/csr/Checks';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useBook, useChapters, useJobs, useOps, useRevealTitle } from '../../data';
import { paths } from '../../routes';
import {
  ActionSheet,
  Button,
  ChapterRow,
  ConfirmSheet,
  ConnectionBanner,
  cx,
  EmptyState,
  Page,
  PartHead,
  ScreenTitle,
  SkeletonLines,
  StatusMessage,
  useIsWide,
  useResumed,
} from '../../ui';
import { RefusedNotice } from '../notes/RefusedTexts';
import styles from './Chapters.module.css';
import { currentGroup, type Group, groupChapters, groupName, groupRange } from './groups';
import { ReadChapterSheet } from './ReadChapterSheet';
import { isLargeTick, isNextOnly, jumpOf, readAfter } from './ticks';
import { UndoBar } from './UndoBar';

/** What waits for an answer in a sheet. */
type Asking =
  | { kind: 'unread'; chapter: Chapter }
  /** One read chapter, or all of a part. */
  | { kind: 'read'; title: string; chapters: Chapter[] }
  | { kind: 'tick'; chapters: Chapter[] }
  | { kind: 'title'; chapter: Chapter };

/** The last change of the ticks. `undo` holds exactly the chapters that it changed. */
interface Change {
  text: string;
  undo: { ids: Id[]; wereRead: boolean } | null;
}

const heading = (chapter: Chapter) =>
  chapter.title ? `${chapterLabel(chapter)}, ${chapter.title}` : chapterLabel(chapter);

const named = (chapters: readonly Chapter[]) =>
  chapters.length === 1 ? chapterLabel(chapters[0] as Chapter) : `${chapters.length} chapters`;

/** What a large step does, for the question before it. */
const consequence = (list: readonly Chapter[], chapters: readonly Chapter[]) => {
  const last = chapterLabel(inReadingOrder(chapters).at(-1) as Chapter);
  const from = furthestRead(list);
  const jump = jumpOf(
    list,
    chapters.map((chapter) => chapter.id),
  );
  const place =
    from && jump > 0
      ? `${last} is ${jump === 1 ? '1 chapter' : `${jump} chapters`} past ${chapterLabel(from)}. `
      : '';
  return `${place}You will see what happens up to ${last}, and the recaps that are missing are written, which uses your AI limit.`;
};

/** Visits of this screen that have been brought to the reading position. Going back keeps the old place. */
const placed = new Set<string>();

/** Opens the list at the last read chapter, once its rows are there. */
const useOpenAt = (isLoaded: boolean) => {
  const row = useRef<HTMLLIElement>(null);
  const { key, pathname } = useLocation();
  const visit = `${key}:${pathname}`;
  const resumed = useResumed()?.from !== undefined;
  useEffect(() => {
    if (!isLoaded || placed.has(visit)) return;
    placed.add(visit);
    if (resumed) return;
    // Where it is in sight already, the title of the screen stays too.
    const element = row.current;
    if (element && element.getBoundingClientRect().bottom > window.innerHeight * 0.85) {
      element.scrollIntoView({ block: 'center' });
    }
  }, [isLoaded, visit, resumed]);
  return row;
};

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
  const [change, setChange] = useState<Change | null>(null);
  const content = useRef<HTMLDivElement>(null);

  const furthest = chapters && furthestRead(chapters);
  const reached = useOpenAt((chapters?.length ?? 0) > 0);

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

  const setRead = (ids: Id[], read: boolean) =>
    dispatch({ type: read ? 'read.tick' : 'read.untick', payload: { bookId, chapterIds: ids } });

  const mark = (chosen: Chapter[], read: boolean) => {
    const ids = chosen.map((chapter) => chapter.id);
    setRead(ids, read);
    setAsking(null);
    setPicking(false);
    setChange(
      read && isNextOnly(list, ids)
        ? null
        : { text: `${named(chosen)} ${read ? 'ticked' : 'unticked'}.`, undo: { ids, wereRead: !read } },
    );
  };

  const undo = () => {
    if (!change?.undo) return;
    setRead(change.undo.ids, change.undo.wereRead);
    setChange({ text: 'Your ticks are back as they were.', undo: null });
    // The button is gone now, and the focus must not go with it.
    content.current?.focus({ preventScroll: true });
  };

  const tick = (unread: Chapter[]) => {
    const ids = unread.map((chapter) => chapter.id);
    if (isLargeTick(list, ids)) setAsking({ kind: 'tick', chapters: unread });
    else mark(unread, true);
  };

  /** The reader says that `chapter` is the last one they have read. */
  const pick = (chapter: Chapter) => {
    const before = chaptersUpTo(list, chapter.id);
    if (before.length > 0) tick(before);
    else if (readAfter(list, chapter.ord).length > 0) {
      setAsking({ kind: 'read', title: heading(chapter), chapters: [chapter] });
    } else setPicking(false);
  };

  const toggle = (chapter: Chapter) => {
    if (picking) pick(chapter);
    else if (chapter.read) setAsking({ kind: 'read', title: heading(chapter), chapters: [chapter] });
    else tick([chapter]);
  };

  const row = (chapter: Chapter) => (
    <li key={chapter.id} ref={chapter.id === furthest?.id ? reached : undefined}>
      <ChapterRow
        chapter={chapter}
        skipped={skipped.has(chapter.id)}
        onToggle={() => toggle(chapter)}
        onMore={picking ? undefined : () => setAsking({ kind: 'unread', chapter })}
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

  const head = (group: Group<Chapter>, open: boolean, onToggleOpen?: () => void) => {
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
          else if (unread.length > 0) tick(unread);
          else setAsking({ kind: 'read', title, chapters: group.chapters });
        }}
      />
    );
  };

  const readSheet = (title: string, chapters: Chapter[]) => {
    const last = inReadingOrder(chapters).at(-1) as Chapter;
    const after = readAfter(list, last.ord);
    const before = chaptersUpTo(list, last.id);
    return (
      <ReadChapterSheet
        title={title}
        count={chapters.length}
        after={after.length}
        before={before.length}
        onGoBack={() => mark(after, false)}
        onUntick={() => mark(chapters, false)}
        onTickBefore={() => tick(before)}
        onClose={() => setAsking(null)}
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
      // Two columns of chapters need more than the width of a text, so the screen sets its own here.
      {...(listColumn
        ? { list: listColumn, listLabel: 'Parts', column: 'full' as const, banner: 'none' as const }
        : { banner: 'all' as const })}
      dock={
        change?.undo && (
          <UndoBar
            key={change.undo.ids.join()}
            text={change.text}
            onUndo={undo}
            onGone={() => setChange(null)}
          />
        )
      }
    >
      <p className="visually-hidden" role="status">
        {change?.text}
      </p>
      <div ref={content} tabIndex={-1} className={cx(styles.screen, listColumn && styles.beside)}>
        {listColumn && <ConnectionBanner withAi />}
        <ScreenTitle>Chapters</ScreenTitle>
        <div className={styles.content}>
          {pickButton && <div className={styles.pick}>{pickButton}</div>}
          <RefusedNotice />
          {notices}
          {chapters?.length === 0 && (
            <>
              <EmptyState title="The chapters are not on this device yet." />
              <SkeletonLines />
            </>
          )}
          {wide && selected ? (
            <div className={styles.detail}>
              {selected.type !== 'single' && head(selected, true)}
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
      </div>

      {asking?.kind === 'unread' && (
        <ActionSheet
          open
          onClose={() => setAsking(null)}
          title={heading(asking.chapter)}
          actions={[
            { icon: CheckIcon, label: 'Tick this chapter', onSelect: () => tick([asking.chapter]) },
            {
              icon: ChecksIcon,
              label: 'Tick everything up to here',
              onSelect: () => tick(chaptersUpTo(list, asking.chapter.id)),
            },
          ]}
        />
      )}
      {asking?.kind === 'read' && readSheet(asking.title, asking.chapters)}
      {asking?.kind === 'tick' && (
        <ConfirmSheet
          open
          title={`Tick ${named(asking.chapters)}?`}
          text={consequence(list, asking.chapters)}
          safeLabel="Cancel"
          revealLabel={`Tick ${named(asking.chapters)}`}
          onSafe={() => setAsking(null)}
          onReveal={() => mark(asking.chapters, true)}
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
