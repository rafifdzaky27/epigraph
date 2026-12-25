import type { Id } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { distance } from './prepare';

interface BookPicture {
  id: Id;
  ownerId: Id;
  bookId: Id;
  chapterId: Id;
  width: number;
  height: number;
  phash: string;
  chosen: 0 | 1;
}

/** Title pages of parts differ in a few words only. Two real illustrations are more than twice as far apart. */
const SAME_DESIGN = 10;
/** So many other chapters must have the same design. */
const REPEATED = 2;

const hasSameDesign = (a: BookPicture, b: BookPicture): boolean =>
  Math.abs(a.width - b.width) <= a.width * 0.05 &&
  Math.abs(a.height / a.width - b.height / b.width) <= 0.15 &&
  distance(a.phash, b.phash) <= SAME_DESIGN;

/**
 * Many books set the titles of chapters and parts as pictures. They say nothing that the chapter list does not
 * say, and they bury the illustrations, so they are taken out. One that the reader chose stays.
 */
export const removeOrnaments = (db: Db): void => {
  const pictures = db
    .prepare<[], BookPicture>(
      `SELECT i.id, i.owner_id AS ownerId, i.book_id AS bookId, i.chapter_id AS chapterId, i.width, i.height,
         i.phash,
         EXISTS (SELECT 1 FROM books b WHERE b.user_hero_image_id = i.id)
           OR EXISTS (SELECT 1 FROM cards c WHERE c.user_hero_image_id = i.id)
           OR EXISTS (SELECT 1 FROM recap_edits e WHERE e.image_id = i.id) AS chosen
       FROM images i WHERE i.origin = 'book' AND i.phash IS NOT NULL AND i.chapter_id IS NOT NULL`,
    )
    .all();
  const isOrnament = (picture: BookPicture): boolean => {
    const chapters = new Set<Id>();
    for (const other of pictures) {
      if (other.bookId !== picture.bookId || other.chapterId === picture.chapterId) continue;
      if (hasSameDesign(picture, other)) chapters.add(other.chapterId);
      if (chapters.size >= REPEATED) return true;
    }
    return false;
  };
  const remove = db.prepare(
    "UPDATE images SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), rev = ? WHERE id = ? AND deleted_at IS NULL",
  );
  transact(db, () => {
    for (const picture of pictures) {
      if (picture.chosen === 0 && isOrnament(picture)) remove.run(nextRev(db, picture.ownerId), picture.id);
    }
  });
};
