import { type Book, type Chapter, furthestRead, nextToRead } from '@epigraph/shared';
import { BookBookmarkIcon } from '@phosphor-icons/react/dist/csr/BookBookmark';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { imageSource, useAsk, useLibrary, useOps, useSession, useSuggestion } from '../../data';
import { paths } from '../../routes';
import { Button, CoverPicture, cx, QuestionField, ReadingLine, StatusMessage } from '../../ui';
import styles from './book-home.module.css';
import { ChangePicture } from './ChangePicture';
import { chapterInSentence, positionLabel } from './position';

/** Longer titles get smaller letters, so that they are never cut. */
const titleSize = (title: string) =>
  title.length <= 20 ? undefined : title.length <= 42 ? styles.long : styles.longest;

const Question = ({ book, label }: { book: Book; label: string }) => {
  const asking = useAsk(book.id);
  const navigate = useNavigate();
  const send = async (text: string) => {
    if (!asking) return navigate(paths.ask(book.id, text));
    try {
      await asking.ask(text);
      navigate(paths.ask(book.id));
    } catch {
      // Ask says why it failed, and the question waits there in the field.
      navigate(paths.ask(book.id, text));
    }
  };
  return <QuestionField placeholder={`Ask about anything up to ${label}`} onSubmit={send} />;
};

const NextStep = ({ book, chapters }: { book: Book; chapters: readonly Chapter[] }) => {
  const suggestion = useSuggestion(book.id);
  const { dispatch } = useOps();
  const tick = (list: readonly Chapter[]) =>
    dispatch({
      type: 'read.tick',
      payload: { bookId: book.id, chapterIds: list.map((chapter) => chapter.id) },
    });
  if (suggestion) {
    return (
      <div className={styles.suggestion}>
        <StatusMessage
          icon={BookBookmarkIcon}
          primary={{ label: 'Update', onClick: () => tick(suggestion.toTick) }}
          secondary={{
            label: 'Not now',
            onClick: () => dispatch({ type: 'position.dismiss', payload: { bookId: book.id } }),
          }}
        >
          Readest says you reached {chapterInSentence(suggestion.chapter)}. Update?
        </StatusMessage>
      </div>
    );
  }
  const next = nextToRead(chapters);
  return (
    next && (
      <Button variant="main" icon={CheckIcon} onClick={() => tick([next])}>
        {`Mark ${chapterInSentence(next)} as read`}
      </Button>
    )
  );
};

/** Picture, title, position, and the two things a reader comes for: ticking a chapter and asking. */
export const BookBlock = ({ book, chapters }: { book: Book; chapters: readonly Chapter[] }) => {
  const [choosing, setChoosing] = useState(false);
  const library = useLibrary();
  const session = useSession();
  const series = library?.series.find((item) => item.id === book.seriesId);
  const last = furthestRead(chapters);
  const position = positionLabel(chapters);
  const openPictures = () => setChoosing(true);
  return (
    <div className={cx(styles.block, book.hero && styles.withHero)}>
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
        <h1 className={cx('t-title', titleSize(book.title))}>{book.title}</h1>
        {book.author && <p className={styles.author}>{book.author}</p>}
        {series && (
          <p className={styles.series}>
            {book.seriesNumber === null ? series.name : `Book ${book.seriesNumber} of ${series.name}`}
          </p>
        )}
      </div>
      {chapters.length > 0 && (
        <>
          <p className={styles.position}>{position}</p>
          <ReadingLine read={book.chaptersRead} total={book.chaptersTotal} label={position} />
          <div className={styles.actions}>
            <NextStep book={book} chapters={chapters} />
            {last && session?.features.ask !== false && (
              <Question book={book} label={chapterInSentence(last)} />
            )}
          </div>
        </>
      )}
      <ChangePicture book={book} open={choosing} onClose={() => setChoosing(false)} />
    </div>
  );
};
