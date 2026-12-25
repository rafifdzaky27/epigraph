import type { AiRecap, Id } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import type { Services } from '../services';

export interface RecapDraft {
  ownerId: Id;
  bookId: Id;
  chapterId: Id;
  /** After the quote check and the audit. Only what is left here is stored. */
  output: AiRecap;
  /** Card and mystery ids by the keys that were used in the prompt. */
  refs: ReadonlyMap<string, Id>;
  held: boolean;
}

/**
 * Stores everything one chapter produced in one transaction: recap, names, facts, summaries, relationships,
 * mysteries, clues, proposed answers and all their dependencies. A new card or mystery with the name of an
 * existing one becomes that one, also when the existing one is hidden from the reader.
 */
export const publishRecap = (_services: Services, _draft: RecapDraft): { recapId: Id } =>
  notImplemented('pipeline publishRecap');
