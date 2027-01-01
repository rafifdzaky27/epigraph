import { type Chapter, chapterLabel, type Id } from '@epigraph/shared';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { useState } from 'react';
import { imageSource, useOps } from '../../data';
import { paths } from '../../routes';
import { Button, QuietLine } from '../../ui';
import type { RecapPicture } from '../chapter-recap/RecapPictures';
import { useChapterPictures } from './MarginPictures';
import styles from './reader.module.css';

interface EndOfChapterProps {
  bookId: Id;
  /** All chapters of the book. */
  chapters: readonly Chapter[];
  chapter: Chapter;
  next: Chapter | null;
  /** The text runs on below, so there is no way to the next chapter needed. */
  isScrolled: boolean;
  onNext(): void;
  onOpen(pictures: readonly RecapPicture[], startAt: Id, from: string): void;
}

/** As many as fit beside each other on a phone. The viewer has the others. */
const SHOWN_PICTURES = 5;

const recapText = ({ recapState }: Chapter, isSearching: boolean): string => {
  if (recapState === 'ready')
    return isSearching ? 'The recap is ready. Its pictures are still being made.' : 'The recap is ready.';
  if (recapState === 'failed') return 'The recap could not be written.';
  if (recapState === 'held') return 'The recap is hidden, it may contain a spoiler.';
  return 'The recap is being written. You can read on.';
};

/** The last thing in a chapter. Both states are equally high, so that no page moves when one becomes the other. */
export const EndOfChapter = ({
  bookId,
  chapters,
  chapter,
  next,
  isScrolled,
  onNext,
  onOpen,
}: EndOfChapterProps) => {
  const { recap, pictures } = useChapterPictures(chapter.id);
  const { dispatch } = useOps();
  const [ticked, setTicked] = useState<Id[] | null>(null);
  const label = chapterLabel(chapter);
  const setRead = (read: boolean, chapterIds: Id[]) =>
    dispatch({ type: read ? 'read.tick' : 'read.untick', payload: { bookId, chapterIds } });
  // Read here or in another app and never marked. Their recaps would leave a hole in the story.
  const before = chapters.filter(({ read, ord }) => !read && ord < chapter.ord);
  const mark = () => {
    const ids = [...before, chapter].map(({ id }) => id);
    setRead(true, ids);
    setTicked(ids);
  };
  return (
    <div className={styles.endOfChapter}>
      {chapter.read ? (
        <>
          <p className={styles.isRead}>
            <CheckIcon size={19} weight="bold" aria-hidden />
            {`${label} is read`}
          </p>
          {pictures.length > 0 && (
            <div className={styles.endPictures}>
              {pictures.slice(0, SHOWN_PICTURES).map(({ block, image }) => (
                <button
                  key={block.id}
                  type="button"
                  aria-label={`Picture: ${block.caption}`}
                  onClick={() => onOpen(pictures, block.id, label)}
                >
                  <img src={imageSource(image, 'thumb')} alt="" draggable={false} />
                </button>
              ))}
            </div>
          )}
          <div className={styles.endButtons}>
            {next && !isScrolled && (
              <Button variant="main" onClick={onNext}>
                Next chapter
              </Button>
            )}
            {!next && (
              <Button variant="main" to={paths.bookHome(bookId)}>
                Finish the book
              </Button>
            )}
            <Button variant="outline" fullWidth to={paths.chapterRecap(bookId, chapter.id)}>
              Open the recap
            </Button>
          </div>
          <QuietLine
            action={
              ticked
                ? {
                    label: 'Undo',
                    onClick: () => {
                      setRead(false, ticked);
                      setTicked(null);
                    },
                  }
                : undefined
            }
          >
            {recapText(chapter, recap?.picturesState === 'searching')}
          </QuietLine>
        </>
      ) : (
        <>
          <p>{`End of ${label}`}</p>
          <div className={styles.endButtons}>
            <Button variant="main" onClick={mark}>
              {`Mark ${before.length > 0 ? 'up to ' : ''}${label} as read`}
            </Button>
            {next && !isScrolled && (
              <Button variant="outline" fullWidth onClick={onNext}>
                Next chapter
              </Button>
            )}
          </div>
          <p>
            {before.length > 0
              ? `${before.length + 1} chapters. Their recaps and pictures use your AI limit.`
              : 'Its recap and pictures appear then. They are made while you read and use your AI limit.'}
          </p>
        </>
      )}
    </div>
  );
};
