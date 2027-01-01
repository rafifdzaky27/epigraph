import {
  type AnswerBody,
  type Chapter,
  chapterLabel,
  type Id,
  newId,
  notRevealedSentence,
  type Question,
} from '@epigraph/shared';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { useNavigate } from 'react-router';
import { useMystery, useOps, useRecap } from '../../data';
import { paths } from '../../routes';
import { Button, ClueQuote, ReadingLine, RowList } from '../../ui';
import { useChapterName } from '../chapter-name';
import styles from './message.module.css';

const SHOWN_CLUES = 3;

type Answered = Extract<AnswerBody, { kind: 'not_revealed' }>;

/** Nothing while the device reads the chapter, or when it is not there. */
const Quoted = ({ chapterId, quote }: { chapterId: Id; quote: string }) => {
  const chapter = useRecap(chapterId)?.chapter;
  const label = useChapterName(chapter);
  return chapter && label ? (
    <ClueQuote quote={quote} to={paths.chapterRecap(chapter.bookId, chapterId)} label={label} />
  ) : null;
};

export interface NotRevealedProps {
  question: Question;
  answer: Answered;
  chapters: Chapter[];
}

export const NotRevealed = ({ question, answer, chapters }: NotRevealedProps) => {
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const asOf = useChapterName(useRecap(answer.asOfChapterId)?.chapter);
  const mystery = useMystery(question.mysteryId ?? '')?.mystery;

  const chapterOf = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  // A clue from another book of the series has no place on the line of this one, only in the list below it.
  const clues = answer.clues
    .flatMap((clue) => {
      const chapter = chapterOf.get(clue.chapterId);
      return chapter ? [{ ...clue, chapter }] : [];
    })
    .sort((a, b) => a.chapter.ord - b.chapter.ord);
  const elsewhere = answer.clues.filter(({ chapterId }) => !chapterOf.has(chapterId));
  const shown = [...elsewhere, ...clues].slice(0, SHOWN_CLUES);
  const total = Math.max(answer.clues.length, mystery?.clues.length ?? 0);
  const last = chapters.findLastIndex((chapter) => chapter.read);

  const save = () =>
    dispatch({
      type: 'question.save_as_mystery',
      payload: { questionId: question.id, mysteryId: newId(), clueIds: answer.clues.map(() => newId()) },
    });

  return (
    <>
      {asOf && <p className="t-recap">{notRevealedSentence(asOf)}</p>}
      <div className={styles.clues}>
        {shown.length > 0 && (
          <>
            <h3 className="t-heading">Clues so far</h3>
            {clues.length > 0 && (
              <ReadingLine
                read={last + 1}
                total={chapters.length}
                clues={clues.map(({ chapter }) => ({
                  position: chapters.indexOf(chapter) + 1,
                  label: String(chapter.number ?? chapterLabel(chapter).charAt(0)),
                }))}
                label={`Clues in ${[...new Set(clues.map(({ chapter }) => chapterLabel(chapter)))].join(', ')}`}
              />
            )}
            <RowList>
              {shown.map((clue) => (
                <Quoted key={`${clue.chapterId}-${clue.quote}`} {...clue} />
              ))}
            </RowList>
          </>
        )}
        <div className={styles.cluesFoot}>
          <span className="t-small">
            {total > 0 && `Showing ${shown.length} of ${total} ${total === 1 ? 'clue' : 'clues'}`}
          </span>
          {mystery ? (
            <Button
              variant="outline"
              icon={ArrowRightIcon}
              onClick={() => navigate(paths.mysteryDetail(question.bookId, mystery.id))}
            >
              Open mystery
            </Button>
          ) : (
            <Button variant="outline" icon={PlusIcon} onClick={save}>
              Save as mystery
            </Button>
          )}
        </div>
      </div>
    </>
  );
};
