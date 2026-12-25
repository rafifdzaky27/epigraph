import type { Id, Mystery, MysteryAnswer } from '@epigraph/shared';

/** A suggestion that waits for the reader. */
export const proposedAnswer = (mystery: Mystery): MysteryAnswer | undefined =>
  mystery.status === 'open' ? mystery.answers.find((answer) => answer.state === 'proposed') : undefined;

export const acceptedAnswer = (mystery: Mystery): MysteryAnswer | undefined =>
  mystery.answers.find((answer) => answer.state === 'accepted');

export const hasNewClue = ({ clues, seenAt }: Mystery): boolean =>
  clues.some((clue) => clue.origin === 'ai' && (!seenAt || clue.addedAt > seenAt));

/** The chapter that the line under a question names. */
export const summaryChapterId = (mystery: Mystery): Id | undefined =>
  mystery.status === 'solved'
    ? acceptedAnswer(mystery)?.sources.at(-1)?.chapterId
    : mystery.clues.at(-1)?.chapterId;

export const summaryLine = (mystery: Mystery, chapter: string | null): string => {
  if (mystery.status === 'solved') {
    return chapter && !mystery.readerAnswer ? `Solved in ${chapter}` : 'Marked as solved';
  }
  const count = mystery.clues.length;
  if (count === 0) return 'No clues yet';
  const clues = `${count} ${count === 1 ? 'clue' : 'clues'}`;
  return chapter ? `${clues}, last in ${chapter}` : clues;
};
