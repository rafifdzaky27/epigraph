import { MANY_PICTURES, SESSION_FOR_MANY_PICTURES, SESSION_FOR_RECAPS } from './status';

/** Claude and Codex give a new allowance this long after the first use of the last one. */
export const SESSION_HOURS = 5;

/** What several chapters need at once, each as a number of full sessions of the service that does it. */
export interface Batch {
  chapters: number;
  /** Writing the recaps. They come before all pictures. */
  recaps: number;
  /** Searching and judging fan art, by the service that writes. */
  searches: number;
  drawings: number;
  /** One account pays for the drawings and the texts. */
  isOneService: boolean;
}

/**
 * In which session the last recap and the last picture are ready, counted from 1. Work stops before a session is
 * full, see `recapsWaitUntil` and `manyPicturesWaitUntil`, and goes on with the next one.
 */
export const sessionsUntilReady = (batch: Batch): { recaps: number; pictures: number } => {
  const forPictures = batch.chapters > MANY_PICTURES ? SESSION_FOR_MANY_PICTURES : SESSION_FOR_RECAPS;
  const recaps = batch.recaps / SESSION_FOR_RECAPS;
  const searches = recaps + batch.searches / forPictures;
  const drawings = batch.drawings / forPictures;
  return {
    recaps: Math.max(1, Math.ceil(recaps)),
    pictures: Math.max(1, Math.ceil(batch.isOneService ? searches + drawings : Math.max(searches, drawings))),
  };
};
