import { type Id, wholeSentences } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';

/** As long as any quote may be. */
export const MAX_CLUE = 400;

/** Clues of earlier versions can begin in the middle of a sentence. Call it at the start. */
export const completeClues = (db: Db): void => {
  const clues = db
    .prepare<[], { id: Id; ownerId: Id; mysteryId: Id; quote: string; text: string }>(
      `SELECT c.id, c.owner_id AS ownerId, c.mystery_id AS mysteryId, c.quote, ch.text FROM clues c
       JOIN chapters ch ON ch.id = c.chapter_id
       WHERE c.origin = 'ai' AND c.quote IS NOT NULL AND ch.text IS NOT NULL
         AND substr(c.quote, 1, 1) BETWEEN 'a' AND 'z'`,
    )
    .all()
    .map((clue) => ({ ...clue, whole: wholeSentences(clue.text, clue.quote, MAX_CLUE) }))
    .filter(({ quote, whole }) => whole !== quote);
  if (clues.length === 0) return;
  transact(db, () => {
    for (const { id, ownerId, mysteryId, whole } of clues) {
      db.prepare('UPDATE clues SET quote = ? WHERE id = ?').run(whole, id);
      db.prepare('UPDATE mysteries SET rev = ? WHERE id = ?').run(nextRev(db, ownerId), mysteryId);
    }
  });
};
