import { type Id, JOB_PRIORITY, now } from '@epigraph/shared';
import { asIfRead, isNextChapter, isNextChapterSql } from '../db/as-if-read';
import type { Db } from '../db/index';
import { type JobHandler, LAST_PRIORITY, leaveRoomThisWeek } from '../jobs/index';
import { spreadPictures } from '../pictures/recap-pictures';
import type { Services } from '../services';
import { planReview } from './review-plan';

const isTicked = (db: Db, ownerId: Id, chapterId: Id): boolean =>
  db
    .prepare<[Id, Id]>('SELECT 1 FROM reads WHERE owner_id = ? AND chapter_id = ?')
    .get(ownerId, chapterId) !== undefined;

/** True for work on a chapter that is made ready before the reader has ticked it. */
export const isAhead = (db: Db, ownerId: Id, chapterId: Id | null): chapterId is Id =>
  chapterId !== null && !isTicked(db, ownerId, chapterId) && isNextChapter(db, ownerId, chapterId);

/**
 * Lets a handler work on the next chapter as if it was ticked. The result is stored and stays hidden like that of
 * any chapter that is not ticked, and the tick shows it at once.
 */
export const withNextChapter =
  (handler: JobHandler): JobHandler =>
  async (run, services) => {
    const { db } = services;
    if (!isAhead(db, run.ownerId, run.chapterId)) return handler(run, services);
    // Nobody waits for it, so it leaves the rest of a week to what the reader asks for.
    if (run.kind === 'recap') leaveRoomThisWeek(services);
    return handler(run, { ...services, db: asIfRead(db, run.ownerId, run.chapterId), shownDb: db });
  };

/**
 * Queues the recap of the next chapter, in the book that the reader ticked last. Only one chapter goes ahead: it is
 * the one they read now, so nothing is made for a book that they leave. It waits behind all other work. Call it at
 * the start and after every change of the ticks. One that failed waits for the tick.
 */
export const planNextChapter = (
  { db, jobs }: Pick<Services, 'db' | 'jobs'>,
  ownerId: Id | null = null,
): void => {
  const chapters = db
    .prepare<{ ownerId: Id | null }, { id: Id; ownerId: Id; bookId: Id; ord: number }>(
      `SELECT ch.id, ch.owner_id AS ownerId, ch.book_id AS bookId, ch.ord
       FROM users u JOIN chapters ch ON ch.owner_id = u.id AND ${isNextChapterSql('ch')}
       WHERE (:ownerId IS NULL OR u.id = :ownerId) AND ch.book_id = (
           SELECT done.book_id FROM reads r JOIN chapters done ON done.id = r.chapter_id AND done.included = 1
           JOIN books b ON b.id = done.book_id AND b.state = 'active' AND b.deleted_at IS NULL
           WHERE r.owner_id = u.id ORDER BY r.at DESC, done.ord DESC LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM recaps x WHERE x.chapter_id = ch.id AND x.owner_id = u.id)
         AND NOT EXISTS (
           SELECT 1 FROM jobs j WHERE j.owner_id = u.id AND j.dedupe_key = 'recap:' || ch.id AND j.state = 'failed')`,
    )
    .all({ ownerId });
  for (const { id, ownerId: reader, bookId, ord } of chapters) {
    jobs.enqueue(reader, {
      kind: 'recap',
      bookId,
      chapterId: id,
      ord,
      dedupeKey: `recap:${id}`,
      isLast: true,
    });
  }
};

/** Everything that a chapter can bring, with the day on which it came. */
const DATED = {
  recap: 'recaps',
  card_name: 'card_names',
  card_fact: 'card_facts',
  card_summary: 'card_summaries',
  relationship: 'relationships',
  mystery: 'mysteries',
  clue: 'clues',
  mystery_answer: 'mystery_answers',
  image: 'images',
};

/**
 * What was prepared for these chapters is news from their first tick on, and not from the day on which it was made.
 * What is still to come for them does not wait behind other work any more. Call it in the transaction of the tick.
 */
export const showPrepared = (services: Services, ownerId: Id, chapterIds: Id[]): void => {
  const { db } = services;
  const ids = JSON.stringify(chapterIds);
  const raise = db.prepare(
    `UPDATE jobs SET priority = ? WHERE owner_id = ? AND kind = ? AND priority = ${LAST_PRIORITY}
       AND state IN ('queued', 'running') AND chapter_id IN (SELECT value FROM json_each(?))`,
  );
  for (const kind of ['recap', 'recap_pictures'] as const) raise.run(JOB_PRIORITY[kind], ownerId, kind, ids);

  const prepared = db
    .prepare<[Id, string], { chapterId: Id; bookId: Id }>(
      `UPDATE recaps SET ahead = 0
       WHERE owner_id = ? AND ahead = 1 AND chapter_id IN (SELECT value FROM json_each(?))
       RETURNING chapter_id AS chapterId, book_id AS bookId`,
    )
    .all(ownerId, ids);
  for (const { chapterId } of prepared) {
    for (const [entity, table] of Object.entries(DATED)) {
      db.prepare(
        `UPDATE ${table} SET created_at = ?
         WHERE id IN (SELECT entity_id FROM deps WHERE entity = ? AND chapter_id = ?)`,
      ).run(now(), entity, chapterId);
    }
  }
  if (prepared.length === 0) return;
  spreadPictures(db, ownerId);
  for (const bookId of new Set(prepared.map((recap) => recap.bookId))) planReview(services, ownerId, bookId);
};
