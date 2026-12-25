import { readFile } from 'node:fs/promises';
import type { Id } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import type { Services } from '../services';
import { paletteOfCopy } from './prepare';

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

/** Picture work that an update or an earlier stop left open. Call it once at the start, before the queue. */
export const resumePictureWork = async (services: Services): Promise<void> => {
  await fillPalettes(services);
  searchAgain(services);
};
