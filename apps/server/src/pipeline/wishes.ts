import type { AiPictureWish, Id } from '@epigraph/shared';
import type { Db } from '../db/index';

/** A higher number lets recaps with too little to see search once more, because the search has become better. */
export const SEARCH_VERSION = 2;

/** A higher number has the drawings of recaps made again, because the drawings have become better. */
export const DRAWING_VERSION = 5;

/** Drawings of this version are right but for their world, so they are looked at before they are made again. */
export const DRAWN_WITHOUT_WORLD = 4;

/** A higher number has the fan art of recaps judged once more, because the rules have become stricter. */
export const JUDGE_VERSION = 1;

/**
 * A picture that a recap would like to have. Stored with the recap until `recap_pictures` finds one. Then a
 * picture block with `blockId` goes directly after the block `afterBlockId`.
 */
export interface PictureWish extends Pick<AiPictureWish, 'subject' | 'caption' | 'search'> {
  blockId: Id;
  afterBlockId: Id;
  cardId: Id | null;
  /** The chapters behind the caption and the search words, which can hold names that the recap does not. */
  deps: Id[];
  /** Wider words for the search, from the first ones on. */
  otherSearches?: string[];
  /** What to draw when nobody has painted the moment. Holds no names. */
  drawing?: string;
  /** The search has ended: the `SEARCH_VERSION` of that time, or true from before there was one. */
  searched?: boolean | number;
  /** The picture that a search with these words found. Its caption is that of the wish. */
  found?: Id;
  /** The `DRAWING_VERSION` of the picture, when the app drew it. */
  drawn?: number;
  /** The service that drew it, or that tried to and got nothing right. */
  drawnBy?: string;
  /** The `JUDGE_VERSION` by which the fan art was judged. */
  judged?: number;
  /** The `EARLY_VERSION` by which a picture that needs later chapters was judged once more. */
  early?: number;
  /** Fan art that was taken away from this moment, and must not come back. */
  refused?: Id[];
}

/** The wishes of one recap, in reading order. For the server only: never send them to a device. */
export const pictureWishes = (db: Db, ownerId: Id, recapId: Id): PictureWish[] => {
  const json = db
    .prepare<[Id, Id], string>('SELECT wishes FROM recaps WHERE id = ? AND owner_id = ?')
    .pluck()
    .get(recapId, ownerId);
  return json
    ? (JSON.parse(json) as (Omit<PictureWish, 'deps'> & Partial<PictureWish>)[]).map((wish) => ({
        deps: [],
        ...wish,
      }))
    : [];
};
