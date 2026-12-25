import type { Id } from '@epigraph/shared';
import type { Services } from '../services';

interface Place {
  id: Id;
  spine_index: number;
  included: number;
  words: number;
}

const byShare = (places: Place[], percentage: number): number => {
  const total = places.reduce((sum, place) => sum + place.words, 0);
  let before = 0;
  const found = places.findIndex((place) => {
    before += place.words;
    return before > percentage * total;
  });
  // A share of the words is only rough, so one chapter is held back.
  return Math.max(0, (found < 0 ? places.length : found) - 1);
};

/**
 * The chapter a position lies in. `progress` is an XPointer whose `DocFragment[n]` counts spine files from 1.
 * When several chapters share a file, the earliest one is taken, so that no unread chapter is suggested.
 */
export const chapterAtPosition = (
  services: Services,
  bookId: Id,
  position: { progress: string; percentage: number },
): Id | null => {
  const places = services.db
    .prepare<[Id], Place>(
      'SELECT id, spine_index, included, words FROM chapters WHERE book_id = ? ORDER BY ord',
    )
    .all(bookId);

  const fragment = /DocFragment(?:\[(\d+)\])?/.exec(position.progress);
  let at: number;
  if (fragment) {
    const spine = Number(fragment[1] ?? 1) - 1;
    at = places.findIndex((place) => place.spine_index === spine);
    // A file without a chapter start continues the chapter before it.
    if (at < 0) at = places.findLastIndex((place) => place.spine_index < spine);
  } else {
    at = byShare(places, position.percentage);
  }
  if (at < 0) return null;

  // A section outside the story stands for the next chapter, or for the last one at the end of the book.
  const chapter =
    places.slice(at).find((place) => place.included) ?? places.findLast((place) => place.included);
  return chapter?.id ?? null;
};
