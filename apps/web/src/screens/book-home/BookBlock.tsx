import { type Book, type Chapter, chapterLabel, furthestRead, nextToRead } from '@epigraph/shared';
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { BookBookmarkIcon } from '@phosphor-icons/react/dist/csr/BookBookmark';
import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { imageSource, localPlace, useLibrary, useOps, usePlace, useSession, useSuggestion } from '../../data';
import { paths } from '../../routes';
import { Button, CoverPicture, cx, openKeyboard, QuietLine, ReadingLine, StatusMessage } from '../../ui';
import { useQuestionDraft } from '../ask/storage';
import { lastPlace } from '../reader/start';
import styles from './book-home.module.css';
import { ChangePicture } from './ChangePicture';
import { chapterInSentence, positionLabel } from './position';

/** A title that needs two or three lines gets smaller letters. It is never cut. */
const useTitleSize = (title: string) => {
  const ref = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another title has other lines.
  useLayoutEffect(() => {
    const heading = ref.current;
    if (!heading) return;
    const lines = () =>
      Math.round(heading.offsetHeight / Number.parseFloat(getComputedStyle(heading).lineHeight));
    const measure = () => {
      delete heading.dataset.size;
      if (!(lines() >= 2)) return;
      heading.dataset.size = 'long';
      if (lines() > 2) heading.dataset.size = 'longest';
    };
    measure();
    // The first measure can happen before the font is there.
    document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [title]);
  return ref;
};

/** Looks like the question field and opens Ask, where the field is. */
const AskLink = ({ book, chapters, label }: { book: Book; chapters: readonly Chapter[]; label: string }) => {
  const draft = useQuestionDraft(book.id, chapters);
  return (
    <Link
      to={paths.ask(book.id)}
      className={styles.ask}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        openKeyboard(draft.value ?? '', (text) => (text ? draft.save(text, draft.deps) : draft.clear()));
      }}
    >
      {`Ask about anything ${label}`}
      <ArrowUpIcon size={21} weight="bold" aria-hidden />
    </Link>
  );
};

/** A second tap so soon was meant for the chapter that the button named before. */
const SAME_TAP_MS = 1000;

const NextStep = ({ book, chapters }: { book: Book; chapters: readonly Chapter[] }) => {
  const [ticked, setTicked] = useState<{ list: readonly Chapter[]; at: number } | null>(null);
  const suggestion = useSuggestion(book.id);
  const { dispatch } = useOps();
  const setRead = (list: readonly Chapter[], read: boolean) =>
    dispatch({
      type: read ? 'read.tick' : 'read.untick',
      payload: { bookId: book.id, chapterIds: list.map((chapter) => chapter.id) },
    });
  const tick = (list: readonly Chapter[]) => {
    if (ticked && Date.now() - ticked.at < SAME_TAP_MS) return;
    setRead(list, true);
    setTicked({ list, at: Date.now() });
  };
  const [first] = ticked?.list ?? [];
  const undo = ticked && first && (
    <QuietLine
      action={{
        label: 'Undo',
        onClick: () => {
          setRead(ticked.list, false);
          setTicked(null);
        },
      }}
    >
      {ticked.list.length === 1
        ? `${chapterLabel(first)} is ticked.`
        : `${ticked.list.length} chapters are ticked.`}
    </QuietLine>
  );
  if (suggestion && suggestion.toTick.length > 0) {
    const [first, ...others] = suggestion.toTick;
    return (
      <div className={styles.suggestion}>
        <StatusMessage
          icon={BookBookmarkIcon}
          primary={{ label: 'Mark as read', onClick: () => tick(suggestion.toTick) }}
          secondary={{
            label: 'Not now',
            onClick: () => dispatch({ type: 'position.dismiss', payload: { bookId: book.id } }),
          }}
        >
          {`In Readest you are in ${chapterInSentence(suggestion.chapter)}. ${
            first && others.length === 0
              ? `Mark ${chapterInSentence(first)} as read too?`
              : `Mark the ${suggestion.toTick.length} unread chapters before it as read?`
          }`}
        </StatusMessage>
      </div>
    );
  }
  const next = nextToRead(chapters);
  if (!furthestRead(chapters)) {
    return (
      <Button variant="outline" fullWidth to={paths.chapters(book.id)}>
        I have already read some of it
      </Button>
    );
  }
  return (
    <>
      {next && (
        <Button variant="outline" fullWidth icon={CheckIcon} onClick={() => tick([next])}>
          {`Mark ${chapterInSentence(next)} as read`}
        </Button>
      )}
      {undo}
    </>
  );
};

/** The way into the book. It names the place where the reader opens. */
const ReadButton = ({ book, chapters }: { book: Book; chapters: readonly Chapter[] }) => {
  const place = lastPlace(chapters, localPlace(book.id), usePlace(book.id));
  const at = chapters.find(({ id }) => id === place?.chapterId);
  const next = nextToRead(chapters);
  const [first] = chapters;
  const isFinished = !next && (!at || at.id === chapters.at(-1)?.id);
  const page = place && 'page' in place && place.page ? `, page ${place.page.toLocaleString('en')}` : '';
  const chapter = at ?? next;
  const [title, detail] = isFinished
    ? ['Read again', first && `From ${chapterInSentence(first)}`]
    : place || furthestRead(chapters)
      ? ['Continue reading', chapter && `${chapterLabel(chapter)}${page}`]
      : ['Start reading', undefined];
  return (
    <Link
      to={paths.reader(book.id, isFinished ? first?.id : undefined)}
      className={cx(styles.read, !detail && styles.short)}
    >
      <BookOpenIcon size={26} aria-hidden />
      <span>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </Link>
  );
};

/** Picture, title, position, and what a reader comes for: the book, ticking a chapter and asking. */
export const BookBlock = ({ book, chapters }: { book: Book; chapters: readonly Chapter[] }) => {
  const [choosing, setChoosing] = useState(false);
  const title = useTitleSize(book.title);
  const library = useLibrary();
  const session = useSession();
  const series = library?.series.find((item) => item.id === book.seriesId);
  const last = furthestRead(chapters);
  const elsewhere = useSuggestion(book.id);
  const position = positionLabel(chapters);
  const openPictures = () => setChoosing(true);
  return (
    <div className={cx(styles.block, book.hero ? styles.withHero : book.cover && styles.withCover)}>
      <div className={styles.top}>
        {book.hero ? (
          <button
            type="button"
            className={styles.window}
            aria-label="Change picture"
            onClick={openPictures}
          />
        ) : book.cover ? (
          <button type="button" className={styles.cover} aria-label="Change picture" onClick={openPictures}>
            <CoverPicture src={imageSource(book.cover, 'screen')} alt="" />
          </button>
        ) : (
          <div className={styles.noPicture}>
            <Button variant="outline" icon={ImageIcon} onClick={openPictures}>
              Add picture
            </Button>
          </div>
        )}
        <div className={styles.names}>
          <h1 ref={title} className={cx('t-title', styles.title)}>
            {book.title}
          </h1>
          {book.author && <p className={styles.author}>{book.author}</p>}
          {series && (
            <p className={styles.series}>
              {book.seriesNumber === null ? series.name : `Book ${book.seriesNumber} of ${series.name}`}
            </p>
          )}
        </div>
      </div>
      {chapters.length > 0 && (
        <>
          <p className={styles.position}>{position}</p>
          {elsewhere?.toTick.length === 0 && (
            <p className="t-small">{`Reading ${chapterInSentence(elsewhere.chapter)} in Readest`}</p>
          )}
          <ReadingLine read={book.chaptersRead} total={book.chaptersTotal} label={position} />
          <div className={styles.actions}>
            <ReadButton book={book} chapters={chapters} />
            <NextStep book={book} chapters={chapters} />
            {last && session?.features.ask !== false && (
              <AskLink
                book={book}
                chapters={chapters}
                label={nextToRead(chapters) ? `up to ${chapterInSentence(last)}` : 'in the book'}
              />
            )}
          </div>
        </>
      )}
      <ChangePicture book={book} open={choosing} onClose={() => setChoosing(false)} />
    </div>
  );
};
