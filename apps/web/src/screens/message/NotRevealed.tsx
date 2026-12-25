import {
  type AnswerBody,
  type Chapter,
  chapterLabel,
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
import styles from './message.module.css';

const SHOWN_CLUES = 3;

type Answered = Extract<AnswerBody, { kind: 'not_revealed' }>;

export interface NotRevealedProps {
  question: Question;
  answer: Answered;
  chapters: Chapter[];
}

export const NotRevealed = ({ question, answer, chapters }: NotRevealedProps) => {
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const asOf = useRecap(answer.asOfChapterId)?.chapter;
  const mystery = useMystery(question.mysteryId ?? '')?.mystery;

  const chapterOf = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  // A clue from an earlier book of the series has no place on the line of this one.
  const clues = answer.clues
    .flatMap((clue) => {
      const chapter = chapterOf.get(clue.chapterId);
      return chapter ? [{ ...clue, chapter }] : [];
    })
    .sort((a, b) => a.chapter.ord - b.chapter.ord);
  const shown = clues.slice(0, SHOWN_CLUES);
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
            <ReadingLine
              read={last + 1}
              total={chapters.length}
              clues={clues.map(({ chapter }) => ({
                position: chapters.indexOf(chapter) + 1,
                label: String(chapter.number ?? chapterLabel(chapter).charAt(0)),
              }))}
              label={`Clues in ${[...new Set(clues.map(({ chapter }) => chapterLabel(chapter)))].join(', ')}`}
            />
            <RowList>
              {shown.map((clue) => (
                <ClueQuote
                  key={`${clue.chapterId}-${clue.quote}`}
                  quote={clue.quote}
                  to={paths.chapterRecap(clue.chapter.bookId, clue.chapterId)}
                  label={chapterLabel(clue.chapter)}
                />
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
