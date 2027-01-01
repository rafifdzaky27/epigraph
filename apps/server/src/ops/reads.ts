import type { Id, Timestamp } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { touchChapterDependents } from '../db/visible';
import { showPrepared } from '../pipeline/ahead';
import { planOutdated } from '../pipeline/outdated';
import { planStories } from '../pipeline/story-plan';
import type { Services } from '../services';

interface ChapterRow {
  id: Id;
  book_id: Id;
  ord: number;
  read: 0 | 1;
  has_recap: 0 | 1;
}

const loadChapters = (db: Db, ownerId: Id, chapterIds: Id[]): ChapterRow[] =>
  db
    .prepare<[{ ownerId: Id; ids: string }], ChapterRow>(
      `SELECT ch.id, ch.book_id, ch.ord,
         EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = ch.id) AS read,
         EXISTS (SELECT 1 FROM recaps x WHERE x.owner_id = :ownerId AND x.chapter_id = ch.id) AS has_recap
       FROM chapters ch
       WHERE ch.owner_id = :ownerId AND ch.included = 1 AND ch.id IN (SELECT value FROM json_each(:ids))
       ORDER BY ch.ord`,
    )
    .all({ ownerId, ids: JSON.stringify(chapterIds) });

const recapKey = (chapterId: Id): string => `recap:${chapterId}`;

/** The picture search of a recap ends without a result while one of its chapters is unticked, so it starts again. */
const resumePictures = ({ db, jobs }: Services, ownerId: Id, chapterIds: Id[]): void => {
  const waiting = db
    .prepare<[Id, string], { id: Id; book_id: Id; chapter_id: Id }>(
      `SELECT id, book_id, chapter_id FROM recaps
       WHERE owner_id = ? AND pictures_state = 'searching' AND id IN (
         SELECT entity_id FROM deps
         WHERE entity = 'recap' AND chapter_id IN (SELECT value FROM json_each(?)))`,
    )
    .all(ownerId, JSON.stringify(chapterIds));
  for (const recap of waiting) {
    jobs.enqueue(ownerId, {
      kind: 'recap_pictures',
      bookId: recap.book_id,
      chapterId: recap.chapter_id,
      targetId: recap.id,
      dedupeKey: `recap_pictures:${recap.id}`,
    });
  }
};

/**
 * Ticks chapters and queues a recap for each one that has none. Stored recaps come back without AI work.
 * Chapters that are ticked already stay as they are. Call `jobs.wake` and publish `sync` after the transaction.
 */
export const tickChapters = (services: Services, ownerId: Id, chapterIds: Id[], at: Timestamp): void => {
  const { db, jobs } = services;
  transact(db, () => {
    const added = loadChapters(db, ownerId, chapterIds).filter((chapter) => chapter.read === 0);
    if (added.length === 0) return;
    const insert = db.prepare('INSERT INTO reads (owner_id, chapter_id, at) VALUES (?, ?, ?)');
    const showJob = db.prepare(
      'UPDATE chapters SET recap_state = ?, recap_error = NULL, recap_job_id = ? WHERE id = ?',
    );
    for (const { id, book_id: bookId, ord, has_recap } of added) {
      insert.run(ownerId, id, at);
      if (has_recap === 1) continue;
      const job = jobs.enqueue(ownerId, {
        kind: 'recap',
        bookId,
        chapterId: id,
        ord,
        dedupeKey: recapKey(id),
      });
      showJob.run(job.state === 'running' ? 'running' : 'queued', job.id, id);
    }
    const ids = added.map((chapter) => chapter.id);
    showPrepared(services, ownerId, ids);
    resumePictures(services, ownerId, ids);
    planOutdated(services);
    touchChapterDependents(db, ownerId, ids, nextRev(db, ownerId));
    planStories(services, ownerId);
  });
};

/** Unticks chapters and cancels their waiting recaps. Everything made from them stays stored, but hidden. */
export const untickChapters = (services: Services, ownerId: Id, chapterIds: Id[]): void => {
  const { db, jobs } = services;
  transact(db, () => {
    const removed = loadChapters(db, ownerId, chapterIds).filter((chapter) => chapter.read === 1);
    if (removed.length === 0) return;
    const remove = db.prepare('DELETE FROM reads WHERE owner_id = ? AND chapter_id = ?');
    const showNone = db.prepare(
      "UPDATE chapters SET recap_state = 'none', recap_error = NULL, recap_job_id = NULL WHERE id = ?",
    );
    const waiting = removed.filter((chapter) => chapter.has_recap === 0);
    for (const { id } of removed) remove.run(ownerId, id);
    if (waiting.length > 0) {
      jobs.cancel(
        ownerId,
        waiting.map((chapter) => recapKey(chapter.id)),
      );
    }
    for (const { id } of waiting) showNone.run(id);
    touchChapterDependents(
      db,
      ownerId,
      removed.map((chapter) => chapter.id),
      nextRev(db, ownerId),
    );
    planStories(services, ownerId);
  });
};
