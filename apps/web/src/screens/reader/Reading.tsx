import {
  type BookText,
  type Chapter,
  type ChapterPages,
  chapterLabel,
  type Id,
  newId,
  type ReadingPlace,
} from '@epigraph/shared';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import {
  bookPictureSource,
  imageSource,
  saveLocalPlace,
  thisDevice,
  useBook,
  useBookmarks,
  useCards,
  useOps,
  useSession,
} from '../../data';
import { paths } from '../../routes';
import { coverEdge } from '../../theme';
import {
  Button,
  credit,
  cx,
  isTextField,
  PictureViewer,
  quoted,
  useWayBack,
  type ViewerPicture,
} from '../../ui';
import type { RecapPicture } from '../chapter-recap/RecapPictures';
import { UndoBar } from '../chapters/UndoBar';
import { AskPanel, type Subject } from './AskPanel';
import { BookmarkButton, BottomBar, TopBar } from './Bars';
import { CardPanel, NewNamePanel } from './CardPanel';
import { ContentsPanel } from './ContentsPanel';
import { EndOfChapter } from './EndOfChapter';
import { layoutOf } from './layout';
import { MarginPictures } from './MarginPictures';
import { Measuring } from './Measuring';
import { MysteryPanel } from './MysteryPanel';
import { lineAt, offsetAtPoint } from './measure';
import { indexNames, newNameAt } from './names';
import { PagedView } from './PagedView';
import { PageIsDark } from './Picture';
import { type Measured, pageInChapter, shareOf, useBookPages } from './pages';
import './themes.css';
import styles from './reader.module.css';
import { ScrolledView } from './ScrolledView';
import { type Picked, SelectionMenu } from './SelectionMenu';
import { SettingsPanel } from './SettingsPanel';
import { FONTS, type ReaderSettings, useReaderSettings } from './settings';
import { clearSelection, type Goal, hasSelection, type Seen, type Tapped, type ViewHandle } from './view';

/** The server gets the place this often at most. The device itself knows every page. */
const REPORT_MS = 30_000;
/** From this width on a panel lies over one side of the pages. Their text stays where it is. */
const BESIDE_FROM = 1000;
const BESIDE = 360;
/** The second tap of a double tap selects the word, when its card is already open. */
const DOUBLE_TAP_MS = 700;

type Open =
  | { type: 'card'; cardId: Id; word: string }
  | { type: 'new'; name: string }
  | { type: 'ask'; subject: Subject }
  | { type: 'mystery'; picked: Picked }
  | { type: 'contents' }
  | { type: 'text' };

/** Size of an element, in whole pixels. */
const useSize = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth || window.innerWidth;
      const height = element.clientHeight || window.innerHeight;
      setSize((now) => (now?.width === width && now.height === height ? now : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
};

/** Counts up when a font arrives, because every line may break elsewhere then. */
const useFontCount = () => {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const { fonts } = document;
    if (!fonts?.addEventListener) return;
    const add = () => setCount((now) => now + 1);
    fonts.addEventListener('loadingdone', add);
    return () => fonts.removeEventListener('loadingdone', add);
  }, []);
  return count;
};

/** Sends the place to the server now and then, and when the reader leaves. */
const useReport = (bookId: Id) => {
  const { dispatch } = useOps();
  const waiting = useRef<{ chapterId: Id; offset: number; share: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const send = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const place = waiting.current;
    waiting.current = null;
    if (!place) return;
    const { id, name } = thisDevice();
    dispatch({ type: 'place.save', payload: { bookId, ...place, deviceId: id, deviceName: name } });
  }, [bookId, dispatch]);
  const latest = useRef(send);
  latest.current = send;
  useEffect(() => {
    const hide = () => document.hidden && latest.current();
    const leave = () => latest.current();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
      latest.current();
    };
  }, []);
  return useCallback((place: { chapterId: Id; offset: number; share: number }) => {
    waiting.current = place;
    timer.current ??= setTimeout(() => latest.current(), REPORT_MS);
  }, []);
};

const leftText = (left: number, label: string | null): string => {
  const pages = left <= 0 ? 'last page' : left === 1 ? '1 page left' : `${left} pages left`;
  if (label) return `${label}, ${pages}`;
  return left <= 0 ? 'Last page of the chapter' : `${pages} in chapter`;
};

interface ReadingProps {
  bookId: Id;
  title: string;
  text: BookText;
  /** All chapters of the book, in reading order. */
  rows: Chapter[];
  start: Goal;
  further: ReadingPlace | null;
}

export const Reading = ({ bookId, title, text, rows, start, further: isElsewhere }: ReadingProps) => {
  const [settings, changeSettings] = useReaderSettings();
  const [stage, size] = useSize();
  const fonts = useFontCount();
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<ViewHandle>(null);
  const navigate = useNavigate();
  const way = useWayBack({ label: 'Home', to: paths.bookHome(bookId) });
  const { dispatch } = useOps();
  const canAsk = useSession()?.features.ask !== false;
  const palette = useBook(bookId)?.palette;

  const [goal, setGoal] = useState(start);
  const [seen, setSeen] = useState<Seen>({ ...start, end: start.offset, pagesBefore: 0, isTurned: false });
  const [back, setBack] = useState<{ chapterId: Id; offset: number } | null>(null);
  const [further, setFurther] = useState(isElsewhere);
  const [areBarsShown, setBarsShown] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [isPanelLeft, setPanelLeft] = useState(false);
  const [viewing, setViewing] = useState<{ pictures: ViewerPicture[]; startAt: string } | null>(null);
  const [notice, setNotice] = useState<{ id: Id; text: string; undo(): void } | null>(null);
  const [isMouse, setMouse] = useState(false);

  const isBeside = window.innerWidth >= BESIDE_FROM && window.innerHeight >= 500;
  const { chapters } = text;
  const layout = useMemo(() => layoutOf(size ?? { width: 390, height: 600 }, settings), [size, settings]);
  const measureKey = `${layout.key} ${layout.gap} ${fonts}`;
  const { pages, report } = useBookPages(bookId, chapters, layout);
  const cards = useCards(bookId);
  const names = useMemo(() => indexNames(cards ?? []), [cards]);
  const bookmarks = useBookmarks(bookId);
  const rowOf = useCallback((id: Id) => rows.find((row) => row.id === id), [rows]);
  const labelOf = useCallback(
    (id: Id) => {
      const row = rowOf(id);
      return row ? chapterLabel(row) : 'Chapter';
    },
    [rowOf],
  );

  const tell = useReport(bookId);
  const hasTurned = useRef(false);
  const look = (next: Seen) => {
    setSeen(next);
    if (next.isTurned) hasTurned.current = true;
    // Opening a book is not reading. An unanswered question about another device must stay possible.
    if (!hasTurned.current) return;
    const share = shareOf(chapters, next);
    const { chapterId, offset } = next;
    const item = chapters.find((other) => other.chapterId === chapterId);
    const within = next.pagesBefore ?? (item ? pageInChapter(item, pages, offset) - 1 : 0);
    const page = pages.before(chapterId) + within + 1;
    saveLocalPlace(bookId, { chapterId, offset, share, page, at: new Date().toISOString() });
    tell({ chapterId, offset, share });
  };

  const jump = (to: Goal) => {
    setBack({ chapterId: seen.chapterId, offset: seen.offset });
    setGoal({ ...to });
    setFurther(null);
    hasTurned.current = true;
  };

  const change = (next: Partial<ReaderSettings>) => {
    // The other way of moving is another view, and it opens where this one is.
    if (next.move) setGoal({ chapterId: seen.chapterId, offset: seen.offset });
    changeSettings(next);
  };

  const { theme } = settings;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the colours of the book arrive with its palette.
  useEffect(() => {
    const colour = root.current && getComputedStyle(root.current).getPropertyValue('--color-page').trim();
    coverEdge(colour || null);
    return () => coverEdge(null);
  }, [theme, palette]);
  useEffect(() => {
    document.title = `${title} · Epigraph`;
  }, [title]);

  // The name that was tapped keeps its colour while its card is open. The text itself is not drawn again for it.
  const touched = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open?.type === 'card' || open?.type === 'new') return;
    touched.current?.removeAttribute('data-open');
    touched.current = null;
  }, [open]);

  /** `x` is where the word stands that was tapped. The panel leaves it in sight, and so does the next one after it. */
  const show = (next: Open | null, x?: number) => {
    if (x !== undefined || !open) setPanelLeft(x !== undefined && x > window.innerWidth - BESIDE - 40);
    setOpen(next);
    setBarsShown(false);
  };

  const openCard = (element: HTMLElement) => {
    touched.current?.removeAttribute('data-open');
    touched.current = element;
    element.setAttribute('data-open', '');
    const right = element.getClientRects()[0]?.right ?? 0;
    show({ type: 'card', cardId: element.dataset.card ?? '', word: element.textContent ?? '' }, right);
  };

  const findNewName = ({ clientX, clientY }: Tapped): string | null => {
    const { chapterId } = seen;
    if (rowOf(chapterId)?.read) return null;
    const at = offsetAtPoint(clientX, clientY);
    const words = at?.paragraph.textContent;
    if (!at || !words) return null;
    const index = chapters.findIndex((chapter) => chapter.chapterId === chapterId);
    return newNameAt(words, at.local, chapters.slice(0, index))?.name ?? null;
  };

  const tap = (tapped: Tapped): boolean => {
    const target = tapped.target instanceof Element ? tapped.target : null;
    if (hasSelection()) return true;
    const name = target?.closest<HTMLElement>('[data-card]');
    if (name) {
      openCard(name);
      return true;
    }
    const picture = target?.closest<HTMLElement>('[data-picture]');
    if (picture) {
      openBookPicture(picture);
      return true;
    }
    if (target?.closest('button, a')) return true;
    if (open) {
      show(null);
      return true;
    }
    if (areBarsShown) {
      setBarsShown(false);
      return true;
    }
    const newName = findNewName(tapped);
    if (newName) show({ type: 'new', name: newName }, tapped.clientX);
    return newName !== null;
  };

  const openBookPicture = (element: HTMLElement) => {
    const chapterId = element.closest<HTMLElement>('[data-flow]')?.dataset.flow ?? '';
    const pieces = chapters.find((chapter) => chapter.chapterId === chapterId)?.pieces ?? [];
    setViewing({
      startAt: element.dataset.picture ?? '',
      pictures: pieces.flatMap((piece) =>
        piece.type === 'picture'
          ? {
              id: String(piece.file),
              src: bookPictureSource(text, piece.file),
              width: piece.width,
              height: piece.height,
              alt: piece.alt ?? '',
              caption: piece.alt ?? '',
              source: `From the book, ${labelOf(chapterId)}`,
            }
          : [],
      ),
    });
  };

  const openRecapPictures = (pictures: readonly RecapPicture[], startAt: Id, from: string) =>
    setViewing({
      startAt,
      pictures: pictures.map(({ block, image }) => ({
        id: block.id,
        src: imageSource(image, 'screen'),
        width: image.width,
        height: image.height,
        alt: image.description ?? block.caption,
        caption: block.caption,
        detail: `From the recap of ${from}`,
        source: credit(image),
        sourceUrl: image.sourceUrl,
      })),
    });

  const saveNote = ({ text: words, chapterId }: Picked) => {
    const noteId = newId();
    dispatch({
      type: 'note.add',
      payload: { noteId, bookId, targetType: 'chapter', targetId: chapterId, text: quoted(words) },
    });
    setNotice({
      id: noteId,
      text: 'Saved as a note',
      undo: () => dispatch({ type: 'note.delete', payload: { noteId } }),
    });
  };
  const saveMystery = ({ text: words, chapterId }: Picked, question: string) => {
    const mysteryId = newId();
    dispatch({ type: 'mystery.add', payload: { mysteryId, bookId, question, cardIds: [] } });
    dispatch({
      type: 'clue.add',
      payload: { clueId: newId(), mysteryId, chapterId, text: quoted(words), quote: null },
    });
    show(null);
    setNotice({
      id: mysteryId,
      text: 'Saved in Mysteries',
      undo: () => dispatch({ type: 'mystery.delete', payload: { mysteryId } }),
    });
  };

  const chapter = chapters.find(({ chapterId }) => chapterId === seen.chapterId);
  const row = rowOf(seen.chapterId);
  const inChapter =
    seen.pagesBefore !== null
      ? seen.pagesBefore + 1
      : chapter
        ? pageInChapter(chapter, pages, seen.offset)
        : 1;
  const page = Math.min(pages.total, pages.before(seen.chapterId) + inChapter);
  const pageOf = ({ chapterId, offset }: { chapterId: Id; offset: number }) => {
    const item = chapters.find((other) => other.chapterId === chapterId);
    return pages.before(chapterId) + (item ? pageInChapter(item, pages, offset) : 1);
  };
  const left = pages.of(seen.chapterId) - inChapter - (layout.across - 1);

  const marks = (bookmarks ?? []).filter(
    ({ chapterId, offset }) => chapterId === seen.chapterId && offset >= seen.offset && offset < seen.end,
  );
  const toggleBookmark = () => {
    if (marks.length > 0) {
      for (const { id } of marks) dispatch({ type: 'bookmark.delete', payload: { bookmarkId: id } });
      return;
    }
    const words = lineAt(chapter?.pieces ?? [], seen.offset) || labelOf(seen.chapterId);
    dispatch({
      type: 'bookmark.add',
      payload: { bookmarkId: newId(), bookId, chapterId: seen.chapterId, offset: seen.offset, text: words },
    });
  };

  const nextRow = (id: Id) => {
    const index = chapters.findIndex(({ chapterId }) => chapterId === id);
    return rowOf(chapters[index + 1]?.chapterId ?? '') ?? null;
  };
  const isPaged = settings.move === 'pages';
  const endOf = ({ chapterId }: ChapterPages) => {
    const own = rowOf(chapterId);
    const next = nextRow(chapterId);
    return (
      own && (
        <EndOfChapter
          bookId={bookId}
          chapters={rows}
          chapter={own}
          next={next}
          isScrolled={!isPaged}
          onNext={() => view.current?.turn(1)}
          onOpen={openRecapPictures}
        />
      )
    );
  };
  const besideOf = (item: ChapterPages, key: string) => {
    const own = rowOf(item.chapterId);
    return (
      own && (
        <MarginPictures
          row={own}
          chapter={item}
          layout={layout}
          isPaged={isPaged}
          measureKey={key}
          onOpen={openRecapPictures}
        />
      )
    );
  };

  const isCovered = viewing !== null || (open !== null && !isBeside);
  const isOpen = viewing !== null || open !== null;
  // Words that are selected by accident while something opens would stay selected below it. iOS then draws the handles
  // over the sheet and keeps every tap for itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for everything that opens.
  useEffect(() => {
    if (!isOpen) return;
    const since = performance.now();
    const clear = () => {
      const node = document.getSelection()?.anchorNode;
      if (!node || !stage.current?.contains(node)) return;
      if (isCovered || performance.now() - since < DOUBLE_TAP_MS) clearSelection();
    };
    clear();
    document.addEventListener('selectionchange', clear);
    return () => document.removeEventListener('selectionchange', clear);
  }, [isOpen, isCovered, open]);

  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (isCovered || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTextField(document.activeElement)) return;
    const focus = document.activeElement;
    const isOnControl = focus instanceof HTMLElement && focus.matches('button, a, input, [role="button"]');
    if (event.key === 'Enter' || event.key === ' ') {
      if (focus instanceof HTMLElement && focus.dataset.card) {
        event.preventDefault();
        openCard(focus);
        return;
      }
      if (event.key === 'Enter' || isOnControl) return;
    }
    if (focus instanceof HTMLInputElement) return;
    const by =
      event.key === 'ArrowRight' || event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey)
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'PageUp' || event.key === ' '
          ? -1
          : 0;
    if (by !== 0) {
      event.preventDefault();
      setBarsShown(false);
      view.current?.turn(by);
    } else if (event.key === 'Escape' && !open) setBarsShown(!areBarsShown);
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

  // The arrows at the sides show while a mouse moves.
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(quiet.current), []);

  const measured = useCallback(
    (chapterId: Id, found: Measured) => report(layout.key, chapterId, found),
    [report, layout.key],
  );
  /** One chapter after the other is laid out behind the page, so that the page numbers are the real ones. */
  const unmeasured =
    isPaged && size && open === null
      ? chapters.find(({ chapterId }) => !pages.startsOf(chapterId))
      : undefined;

  const View = isPaged ? PagedView : ScrolledView;
  const leave = () => {
    const to = way?.leading;
    if (to?.onClick) to.onClick();
    else navigate(to?.to ?? paths.bookHome(bookId), { replace: true });
  };
  const close = () => setOpen(null);
  const panel = { isBeside, onClose: close };
  return (
    <div
      ref={root}
      className={cx(styles.reader, isMouse && styles.withMouse)}
      data-reader-theme={theme}
      data-panel={isPanelLeft ? 'left' : 'right'}
      data-covered={isCovered || undefined}
      style={
        {
          '--size': `${layout.fontSize}px`,
          '--line': `${layout.lineHeight}px`,
          '--font-book': FONTS[settings.font].family,
          '--beside': `${BESIDE}px`,
        } as CSSProperties
      }
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse') return;
        clearTimeout(quiet.current);
        quiet.current = setTimeout(() => setMouse(false), 2200);
        if (!isMouse) setMouse(true);
      }}
    >
      <main className={cx(styles.book, !isPaged && styles.inFlow)} aria-label={title}>
        <div ref={stage} className={styles.stage}>
          {size && (
            <PageIsDark value={theme === 'epigraph'}>
              <View
                ref={view}
                book={text}
                layout={layout}
                measureKey={measureKey}
                goal={goal}
                names={names}
                labelOf={labelOf}
                endOf={endOf}
                besideOf={besideOf}
                onMeasured={measured}
                onSeen={look}
                onTap={tap}
                onToggleBars={() => setBarsShown(!areBarsShown)}
              />
            </PageIsDark>
          )}
        </div>
        {isPaged && !areBarsShown && (
          <p className={styles.foot}>{leftText(left, row?.read ? chapterLabel(row) : null)}</p>
        )}
        {isPaged && (
          <>
            <button
              type="button"
              className={cx(styles.arrow, styles.before)}
              aria-label="Previous page"
              onClick={() => view.current?.turn(-1)}
            >
              <CaretLeftIcon size={20} weight="bold" aria-hidden />
            </button>
            <button
              type="button"
              className={cx(styles.arrow, styles.after)}
              aria-label="Next page"
              onClick={() => view.current?.turn(1)}
            >
              <CaretRightIcon size={20} weight="bold" aria-hidden />
            </button>
          </>
        )}
        {areBarsShown && (
          <>
            <TopBar
              title={labelOf(seen.chapterId)}
              closeLabel={`Close the book, back to ${way?.leading.label ?? 'Home'}`}
              onLeave={leave}
              onContents={() => show({ type: 'contents' })}
              onText={() => show({ type: 'text' })}
            />
            <BottomBar
              page={page}
              across={layout.across}
              total={pages.total}
              back={back && pageOf(back)}
              onBack={() => {
                if (!back) return;
                setGoal({ ...back });
                setBack(null);
              }}
              onAsk={canAsk ? () => show({ type: 'ask', subject: null }) : undefined}
            />
          </>
        )}
        <div className={cx(styles.corner, areBarsShown && styles.inBar)}>
          <BookmarkButton isMarked={marks.length > 0} onToggle={toggleBookmark} />
        </div>
        {further && (
          <div className={styles.further} role="status">
            <p>
              {`You are further on your ${further.deviceName}: ${labelOf(further.chapterId)}, page ${pageOf(further).toLocaleString('en')}.`}
            </p>
            <div>
              <Button
                variant="small"
                onClick={() => jump({ chapterId: further.chapterId, offset: further.offset })}
              >
                Go there
              </Button>
              <Button variant="outline" onClick={() => setFurther(null)}>
                Stay here
              </Button>
            </div>
          </div>
        )}
        <div className={styles.notice} role="status">
          {notice && (
            <UndoBar
              key={notice.id}
              text={notice.text}
              onUndo={() => {
                notice.undo();
                setNotice(null);
              }}
              onGone={() => setNotice(null)}
            />
          )}
        </div>
        <SelectionMenu
          root={stage}
          canAsk={canAsk}
          onAsk={(picked) => show({ type: 'ask', subject: { type: 'quote', text: picked.text } })}
          onNote={saveNote}
          onMystery={(picked) => show({ type: 'mystery', picked })}
        />
      </main>
      {open?.type === 'card' && (
        <CardPanel
          key={open.cardId}
          bookId={bookId}
          cardId={open.cardId}
          word={open.word}
          canAsk={canAsk}
          onAsk={(name) => show({ type: 'ask', subject: { type: 'name', name } })}
          {...panel}
        />
      )}
      {open?.type === 'new' && <NewNamePanel name={open.name} {...panel} />}
      {open?.type === 'ask' && <AskPanel bookId={bookId} chapters={rows} subject={open.subject} {...panel} />}
      {open?.type === 'mystery' && (
        <MysteryPanel
          quote={open.picked.text}
          onSave={(question) => saveMystery(open.picked, question)}
          {...panel}
        />
      )}
      {open?.type === 'text' && <SettingsPanel settings={settings} onChange={change} {...panel} />}
      {open?.type === 'contents' && (
        <ContentsPanel
          chapters={rows.filter(({ id }) => chapters.some(({ chapterId }) => chapterId === id))}
          currentId={seen.chapterId}
          page={page}
          bookmarks={bookmarks ?? []}
          pageOf={(bookmark) => pageOf(bookmark) - pages.before(bookmark.chapterId)}
          onOpen={(chapterId, offset) => {
            jump({ chapterId, offset });
            close();
          }}
          onRemove={({ id }) => dispatch({ type: 'bookmark.delete', payload: { bookmarkId: id } })}
          {...panel}
        />
      )}
      {viewing && viewing.pictures.length > 0 && (
        <PictureViewer
          pictures={viewing.pictures}
          startAt={viewing.startAt}
          onClose={() => setViewing(null)}
        />
      )}
      {unmeasured && (
        <Measuring
          key={`${measureKey} ${unmeasured.chapterId}`}
          chapter={unmeasured}
          label={labelOf(unmeasured.chapterId)}
          book={text}
          layout={layout}
          names={names}
          end={endOf(unmeasured)}
          onMeasured={measured}
        />
      )}
    </div>
  );
};
