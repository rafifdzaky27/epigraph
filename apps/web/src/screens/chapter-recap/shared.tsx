import { type Chapter, chapterLabel, type Id, type Mystery, recapsWaitUntil } from '@epigraph/shared';
import { useCards, useConnection, useStatus } from '../../data';
import { paths } from '../../routes';
import { formatMoment, ListRow, RowList } from '../../ui';
import { MysteryPicture, MysterySummary } from '../mysteries/parts';

/**
 * Why new recaps are not being made right now, or null while they are. An empty text means that the banner of
 * the page already says it: no connection, or Claude is not available.
 */
export const useWorkWaits = (): string | null => {
  const connection = useConnection();
  const status = useStatus();
  if (connection.state !== 'online' || (status !== undefined && status.ai.state !== 'ok')) return '';
  const until = status && recapsWaitUntil(status.ai);
  return until ? ` New recaps continue at ${formatMoment(until)}, so that Ask still works until then.` : null;
};

const clueLine = ({ clues }: Mystery, chapters: readonly Chapter[]): string => {
  if (clues.length === 0) return 'No clues yet';
  const count = clues.length === 1 ? '1 clue' : `${clues.length} clues`;
  // The last clue may stand in another book of the series, which has its own chapter numbers.
  const last = chapters.find((chapter) => chapter.id === clues.at(-1)?.chapterId);
  return last ? `${count}, last in ${chapterLabel(last)}` : count;
};

const hasNewClue = ({ clues, seenAt }: Mystery): boolean =>
  clues.some((clue) => clue.origin === 'ai' && (seenAt === null || clue.addedAt > seenAt));

export interface MysteryRowsProps {
  bookId: Id;
  mysteries: readonly Mystery[];
  chapters: readonly Chapter[];
}

export const MysteryRows = ({ bookId, mysteries, chapters }: MysteryRowsProps) => {
  const cards = useCards(bookId);
  // After many chapters at once all are new. A mark on each would say nothing.
  const marks = mysteries.length === 1 || !mysteries.every(hasNewClue);
  return (
    <RowList>
      {mysteries.map((mystery) => (
        <ListRow
          key={mystery.id}
          title={mystery.question}
          detail={<MysterySummary mystery={mystery} line={clueLine(mystery, chapters)} />}
          picture={<MysteryPicture mystery={mystery} cards={cards} />}
          isNew={marks && hasNewClue(mystery)}
          to={paths.mysteryDetail(bookId, mystery.id)}
        />
      ))}
    </RowList>
  );
};
