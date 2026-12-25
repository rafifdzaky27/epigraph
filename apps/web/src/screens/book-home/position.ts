import { type Chapter, chapterLabel, furthestRead } from '@epigraph/shared';

/** "Chapter 46 of 75", or only the name for a prologue or an interlude, which have no total. */
export const positionLabel = (chapters: readonly Chapter[]): string => {
  const last = furthestRead(chapters);
  if (!last) return 'Nothing read yet';
  const total = Math.max(...chapters.map(({ kind, number }) => (kind === 'chapter' ? (number ?? 0) : 0)));
  const hasTotal = last.kind === 'chapter' && last.number !== null;
  return hasTotal ? `${chapterLabel(last)} of ${total}` : chapterLabel(last);
};

/** For use inside a sentence: "the Prologue", but "Chapter 47". */
export const chapterInSentence = (chapter: Chapter): string =>
  chapter.number === null && (['prelude', 'prologue', 'epilogue'] as string[]).includes(chapter.kind)
    ? `the ${chapterLabel(chapter)}`
    : chapterLabel(chapter);
