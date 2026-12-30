import { type Bookmark, type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import { BookmarkSimpleIcon } from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { useEffect, useRef, useState } from 'react';
import { cx, formatDay, IconButton, Tabs } from '../../ui';
import { Panel } from './Panel';
import styles from './panel.module.css';

const DAY_MS = 86_400_000;

/** "Today", "Yesterday" or "20 December". */
export const dayName = (iso: string, now = new Date()): string => {
  const day = new Date(iso).toDateString();
  if (day === now.toDateString()) return 'Today';
  return day === new Date(now.getTime() - DAY_MS).toDateString() ? 'Yesterday' : formatDay(iso);
};

interface ContentsPanelProps {
  chapters: readonly Chapter[];
  currentId: Id;
  /** Page of the book. */
  page: number;
  bookmarks: readonly Bookmark[];
  isBeside: boolean;
  /** Page inside its chapter. */
  pageOf(bookmark: Bookmark): number;
  onOpen(chapterId: Id, offset: number): void;
  onRemove(bookmark: Bookmark): void;
  onClose(): void;
}

export const ContentsPanel = ({
  chapters,
  currentId,
  page,
  bookmarks,
  isBeside,
  pageOf,
  onOpen,
  onRemove,
  onClose,
}: ContentsPanelProps) => {
  const [tab, setTab] = useState<'contents' | 'bookmarks'>('contents');
  const current = useRef<HTMLLIElement>(null);
  // The sheet has opened by now. Before that a row has no place to scroll to.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list is drawn anew when the reader comes back to it.
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'center' });
  }, [tab]);
  return (
    <Panel
      title="Contents"
      isTitleHidden
      isBeside={isBeside}
      isTall
      onClose={onClose}
      top={
        <Tabs
          label="Show"
          size="row"
          options={[
            { value: 'contents', label: 'Contents' },
            { value: 'bookmarks', label: 'Bookmarks' },
          ]}
          value={tab}
          onChange={setTab}
        />
      }
    >
      {tab === 'contents' ? (
        <ol>
          {chapters.map((chapter) => {
            const isHere = chapter.id === currentId;
            // The rows hide the title of a chapter until it is read. On its own first page the book shows it.
            const label = chapterLabel(chapter);
            return (
              <li key={chapter.id} ref={isHere ? current : undefined}>
                <button
                  type="button"
                  className={cx(styles.row, isHere && styles.here)}
                  aria-current={isHere ? 'location' : undefined}
                  onClick={() => onOpen(chapter.id, 0)}
                >
                  <span>
                    {chapter.read && chapter.title && !isHere && <small>{label}</small>}
                    {chapter.read || isHere ? (
                      <strong>{(!isHere && chapter.title) || label}</strong>
                    ) : (
                      <span className={styles.unread}>{label}</span>
                    )}
                    {isHere && <small>{`You are here, page ${page.toLocaleString('en')}`}</small>}
                  </span>
                  {chapter.read && <CheckIcon size={19} weight="bold" aria-label="Read" />}
                </button>
              </li>
            );
          })}
        </ol>
      ) : bookmarks.length === 0 ? (
        <p className="t-body" style={{ paddingTop: 20 }}>
          No bookmarks yet. Tap the ribbon in the upper corner of a page to keep it.
        </p>
      ) : (
        <ul>
          {bookmarks.map((bookmark) => {
            const chapter = chapters.find(({ id }) => id === bookmark.chapterId);
            return (
              <li key={bookmark.id} className={styles.bookmark}>
                <BookmarkSimpleIcon size={20} weight="fill" aria-hidden />
                <button type="button" onClick={() => onOpen(bookmark.chapterId, bookmark.offset)}>
                  <span className={styles.sentence}>{bookmark.text}</span>
                  <span className="t-small">
                    {`${chapter ? `${chapterLabel(chapter)}, page ${pageOf(bookmark)} · ` : ''}${dayName(bookmark.createdAt)}`}
                  </span>
                </button>
                <IconButton
                  icon={TrashIcon}
                  size={18}
                  label="Remove bookmark"
                  onClick={() => onRemove(bookmark)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
};
