import { type Id, RECAP_VERSION } from '@epigraph/shared';
import { hasNewestLogic } from '../ai-modes';
import type { Db } from '../db/index';
import type { Services } from '../services';

/** After every new recap of the book and before the look at the whole book. */
const AFTER_NEW_RECAPS = 900_000;

const OUTDATED = `coalesce(json_extract(x.body, '$.version'), 1) < ${RECAP_VERSION} AND x.held = 0`;

export const isOutdated = (db: Db, recapId: Id): boolean =>
  db.prepare<[Id]>(`SELECT 1 FROM recaps x WHERE x.id = ? AND ${OUTDATED}`).get(recapId) !== undefined;

/** The pictures of a recap come before the next recap is written, so only a few wait at a time. */
const AT_ONCE = 2;

/**
 * Queues the next recaps of earlier versions, the latest chapter first. Call it at the start, after ticks and
 * when the pictures of a recap are done. One that failed waits for the reader to try it again.
 */
export const planOutdated = ({ db, jobs }: Pick<Services, 'db' | 'jobs'>): void => {
  const recaps = db
    .prepare<[number], { id: Id; ownerId: Id; bookId: Id; ord: number }>(
      `SELECT x.id, x.owner_id AS ownerId, x.book_id AS bookId, ch.ord FROM recaps x
       JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       JOIN chapters ch ON ch.id = x.chapter_id AND ch.included = 1
       JOIN books b ON b.id = x.book_id AND b.state = 'active' AND b.deleted_at IS NULL
       WHERE ${OUTDATED} AND ${hasNewestLogic('b.id')} AND b.ai_mode <> 'low' AND NOT EXISTS (
         SELECT 1 FROM jobs j WHERE j.owner_id = x.owner_id AND j.state = 'failed'
           AND j.dedupe_key = 'recap_parts:' || x.id)
       ORDER BY ch.ord DESC LIMIT ?`,
    )
    .all(AT_ONCE);
  for (const { id, ownerId, bookId, ord } of recaps) {
    jobs.enqueue(ownerId, {
      kind: 'recap',
      bookId,
      targetId: id,
      ord: AFTER_NEW_RECAPS - ord,
      dedupeKey: `recap_parts:${id}`,
    });
  }
};
