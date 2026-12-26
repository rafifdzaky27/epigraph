import { readFile } from 'node:fs/promises';
import type { Id } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import type { Services } from '../services';
import { cardJobKey, mainCardsFirst } from './card-wishes';
import { removeMistaken } from './jobs';
import { removeOrnaments } from './ornaments';
import { paletteOfCopy } from './prepare';
import { restoreQuota } from './quota';
import { spreadPictures } from './recap-pictures';

/** Gives every picture without colours new ones, and passes them on to the books that show it. */
const fillPalettes = async ({ db, files }: Services): Promise<void> => {
  const missing = db
    .prepare<[], { id: Id; ownerId: Id; sha256: string }>(
      `SELECT i.id, i.owner_id AS ownerId, f.sha256 FROM images i JOIN files f ON f.id = i.thumb_file_id
       WHERE i.palette IS NULL AND i.deleted_at IS NULL`,
    )
    .all();
  const save = db.prepare('UPDATE images SET palette = ?, rev = ? WHERE id = ?');
  const saveBook = db.prepare(
    'UPDATE books SET palette = ?, rev = ? WHERE coalesce(user_hero_image_id, cover_image_id) = ?',
  );
  for (const { id, ownerId, sha256 } of missing) {
    try {
      const palette = JSON.stringify(await paletteOfCopy(await readFile(files.path(sha256))));
      transact(db, () => {
        const rev = nextRev(db, ownerId);
        save.run(palette, rev, id);
        saveBook.run(palette, rev, id);
      });
    } catch (error) {
      // Without colours the book has the default ones. That must not stop the app.
      console.error(error);
    }
  }
};

const searchAgain = ({ db, jobs }: { db: Db; jobs: Services['jobs'] }): void => {
  const waiting = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id; chapterId: Id }>(
      `SELECT x.id, x.owner_id AS ownerId, x.book_id AS bookId, x.chapter_id AS chapterId FROM recaps x
       JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       JOIN chapters ch ON ch.id = x.chapter_id
       WHERE x.pictures_state = 'searching' ORDER BY ch.ord DESC`,
    )
    .all();
  transact(db, () => {
    for (const { id, ownerId, bookId, chapterId } of waiting) {
      jobs.enqueue(ownerId, {
        kind: 'recap_pictures',
        bookId,
        chapterId,
        targetId: id,
        dedupeKey: `recap_pictures:${id}`,
      });
    }
  });
};

/** A new version may search better or have more quota, so cards that waited to be drawn start over. */
const releaseWaiting = (db: Db): void => {
  db.prepare(
    `UPDATE jobs SET run_after = NULL, error = NULL
     WHERE kind = 'recap_pictures' AND state = 'queued' AND error = 'picture_quota'`,
  ).run();
};

/** Fan art that cards got before anybody asked whether it is a good picture of them, or under looser rules. */
const judgeAgain = ({ db, jobs }: { db: Db; jobs: Services['jobs'] }): void => {
  const cards = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id; chapterId: Id; isOpen: 0 | 1 }>(
      `SELECT c.id, c.owner_id AS ownerId, ch.book_id AS bookId, ch.id AS chapterId, min(ch.ord),
         max(x.fit IS NULL) AS isOpen FROM cards c
       JOIN card_images x ON x.card_id = c.id AND x.role = 'gallery'
       JOIN images i ON i.id = x.image_id AND i.origin = 'fanart' AND i.deleted_at IS NULL
       JOIN card_facts f ON f.card_id = c.id
       JOIN chapters ch ON ch.id = f.chapter_id
       JOIN reads r ON r.owner_id = c.owner_id AND r.chapter_id = ch.id
       WHERE c.user_hero_image_id IS NULL AND c.user_hero_removed = 0
         AND NOT EXISTS (SELECT 1 FROM picture_candidates p WHERE p.screen_file_id = i.screen_file_id)
       GROUP BY c.id`,
    )
    .all();
  transact(db, () => {
    for (const { id, ownerId, bookId, chapterId, isOpen } of cards) {
      // The AI may have to wait for its limit, and a wrong face is worse than none.
      const isChanged = removeMistaken(db, ownerId, id);
      if (!isChanged && isOpen === 0) continue;
      const dedupeKey = cardJobKey(id);
      jobs.enqueue(ownerId, { kind: 'recap_pictures', bookId, chapterId, targetId: id, dedupeKey });
    }
  });
};

/** Recaps of earlier versions repeat pictures, and most were made before the main characters had one. */
const spreadAgain = (db: Db): void => {
  const owners = db.prepare<[], Id>('SELECT DISTINCT owner_id FROM recaps').pluck().all();
  for (const ownerId of owners) spreadPictures(db, ownerId);
};

/** Picture work that an update or an earlier stop left open. Call it once at the start, before the queue. */
export const resumePictureWork = async (services: Services): Promise<void> => {
  removeOrnaments(services.db);
  await fillPalettes(services);
  searchAgain(services);
  restoreQuota(services);
  releaseWaiting(services.db);
  judgeAgain(services);
  spreadAgain(services.db);
  mainCardsFirst(services.db);
};
