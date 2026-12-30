import { readFile } from 'node:fs/promises';
import type { Id, RecapBody } from '@epigraph/shared';
import { hasNewestLogic, rulesOf } from '../ai-modes';
import { type Db, nextRev, transact } from '../db/index';
import { captionFrom } from '../pipeline/text';
import { type PictureWish, SEARCH_VERSION } from '../pipeline/wishes';
import type { Services } from '../services';
import {
  cardJobKey,
  cardsWithoutPicture,
  hasPoorDrawing,
  mainCardsFirst,
  mayBeDrawnNow,
  recapPicturesOrd,
} from './card-wishes';
import { withoutRemark } from './check';
import { lateWishes, wantsEarlyPicture } from './early';
import { removeMistaken } from './jobs';
import { oldFinds } from './judge-again';
import { oldDrawings } from './old-drawings';
import { removeOrnaments } from './ornaments';
import { painterOf } from './painter';
import { paletteOfCopy } from './prepare';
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

/**
 * Opens recaps for one more search that an earlier `SEARCH_VERSION` left with too little to see. The drawings of
 * that time go, because nobody looked for mistakes in them. What the reader changed stays.
 */
const openForSearch = (db: Db): void => {
  const recaps = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id; body: string; wishes: string }>(
      `SELECT x.id, x.owner_id AS ownerId, x.book_id AS bookId, x.body, x.wishes FROM recaps x
       WHERE ${hasNewestLogic('x.book_id')} AND x.pictures_state IN ('done', 'searching') AND json_array_length(coalesce(x.wishes, '[]')) > 0`,
    )
    .all();
  const isDrawn = db.prepare<[Id], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'ai'").pluck();
  const isEdited = db
    .prepare<[Id, Id], 1>('SELECT 1 FROM recap_edits WHERE recap_id = ? AND block_id = ?')
    .pluck();
  const save = db.prepare(
    "UPDATE recaps SET body = ?, wishes = ?, pictures_state = 'searching', rev = ? WHERE id = ?",
  );
  transact(db, () => {
    for (const recap of recaps) {
      const body = JSON.parse(recap.body) as RecapBody;
      const wishes = JSON.parse(recap.wishes) as PictureWish[];
      const asked = new Set(wishes.map(({ blockId }) => blockId));
      const blocks = body.blocks.filter(
        (block) =>
          block.type !== 'picture' ||
          !asked.has(block.id) ||
          isDrawn.get(block.imageId) === undefined ||
          isEdited.get(recap.id, block.id) !== undefined,
      );
      const inPlace = new Set(blocks.map(({ id }) => id));
      const open = wishes.filter(({ blockId }) => !inPlace.has(blockId));
      const isOld = open.some(({ searched }) => searched && searched !== SEARCH_VERSION);
      if (!isOld || wishes.length - open.length >= rulesOf(db, recap.bookId).picturesPerRecap) continue;
      for (const wish of open) {
        delete wish.searched;
        delete wish.found;
      }
      const rev = nextRev(db, recap.ownerId);
      save.run(JSON.stringify({ ...body, blocks }), JSON.stringify(wishes), rev, recap.id);
    }
  });
};

/**
 * Opens recaps that show a drawing of an earlier `DRAWING_VERSION`, fan art of an earlier `JUDGE_VERSION`, or a
 * picture that needs later chapters.
 */
const openForReview = (services: Services): void => {
  const { db } = services;
  const painter = painterOf(services);
  const recaps = db
    .prepare<[], { id: Id; chapterId: Id; body: string; wishes: string }>(
      `SELECT id, chapter_id AS chapterId, body, wishes FROM recaps
       WHERE ${hasNewestLogic('book_id')} AND pictures_state = 'done' AND json_array_length(coalesce(wishes, '[]')) > 0`,
    )
    .all();
  const open = db.prepare("UPDATE recaps SET pictures_state = 'searching' WHERE id = ?");
  transact(db, () => {
    for (const { id, chapterId, body, wishes } of recaps) {
      const recap = [db, id, JSON.parse(body), JSON.parse(wishes)] as const;
      const isLate = () => lateWishes(db, { id, chapterId }, recap[2], recap[3]).length > 0;
      if (oldDrawings(...recap, painter).length > 0 || oldFinds(...recap).length > 0 || isLate())
        open.run(id);
    }
  });
};

/** Captions of earlier versions can end with a remark of the checker, or be too long to be sent. */
const tidyCaptions = (db: Db): void => {
  const recaps = db
    .prepare<[], { id: Id; ownerId: Id; json: string }>(
      'SELECT id, owner_id AS ownerId, body AS json FROM recaps WHERE body IS NOT NULL',
    )
    .all();
  const save = db.prepare('UPDATE recaps SET body = ?, rev = ? WHERE id = ?');
  transact(db, () => {
    for (const { id, ownerId, json } of recaps) {
      const body = JSON.parse(json) as RecapBody;
      const blocks = body.blocks.map((block) =>
        block.type === 'picture' ? { ...block, caption: captionFrom(withoutRemark(block.caption)) } : block,
      );
      const tidy = JSON.stringify({ ...body, blocks });
      if (tidy !== JSON.stringify(body)) save.run(tidy, nextRev(db, ownerId), id);
    }
  });
};

/** Queues the recaps that still look for pictures. The newest comes first, also when its job waits already. */
const searchAgain = ({ db, jobs }: { db: Db; jobs: Services['jobs'] }): void => {
  const waiting = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id; chapterId: Id; chapterOrd: number }>(
      `SELECT x.id, x.owner_id AS ownerId, x.book_id AS bookId, x.chapter_id AS chapterId, ch.ord AS chapterOrd
       FROM recaps x
       JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       JOIN chapters ch ON ch.id = x.chapter_id
       WHERE x.pictures_state = 'searching' ORDER BY ch.ord DESC`,
    )
    .all();
  const putInOrder = db.prepare("UPDATE jobs SET ord = ? WHERE dedupe_key = ? AND state = 'queued'");
  transact(db, () => {
    for (const { id, ownerId, bookId, chapterId, chapterOrd } of waiting) {
      const ord = recapPicturesOrd(chapterOrd);
      const dedupeKey = `recap_pictures:${id}`;
      jobs.enqueue(ownerId, {
        kind: 'recap_pictures',
        bookId,
        chapterId,
        targetId: id,
        ord,
        dedupeKey,
      });
      putInOrder.run(ord, dedupeKey);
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
       WHERE ${hasNewestLogic('ch.book_id')} AND c.user_hero_image_id IS NULL AND c.user_hero_removed = 0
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

/**
 * Cards that a poorer service drew, whose drawings earlier rules refused, or whose picture needs later chapters. They
 * come before the recaps, whose drawings show the same people. A drawing that passed its check is not looked at
 * again when the rules change: that would cost much, and the reader can ask for a new one.
 */
const drawCardsAgain = (services: Services): void => {
  const { db, jobs } = services;
  const painter = painterOf(services);
  const cards = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id; chapterId: Id }>(
      `SELECT c.id, c.owner_id AS ownerId, ch.book_id AS bookId, ch.id AS chapterId, min(ch.ord) FROM cards c
       JOIN card_facts f ON f.card_id = c.id
       JOIN chapters ch ON ch.id = f.chapter_id
       JOIN reads r ON r.owner_id = c.owner_id AND r.chapter_id = ch.id
       WHERE ${hasNewestLogic('ch.book_id')} GROUP BY c.id`,
    )
    .all();
  const wasSearched = db.prepare<[Id], 1>('SELECT 1 FROM picture_rounds WHERE card_id = ?').pluck();
  for (const { id, ownerId, bookId, chapterId } of cards) {
    const needsEarly = (cardId: Id) => wantsEarlyPicture(db, ownerId, cardId);
    // Words for ideas could not get a picture before, so no recap asked for one.
    const { searchFrom } = rulesOf(db, bookId);
    const isNew = () => cardsWithoutPicture(db, ownerId, [id], searchFrom).length > 0 && !wasSearched.get(id);
    if (
      !hasPoorDrawing(db, id, painter) &&
      !(painter && mayBeDrawnNow(db, id)) &&
      !isNew() &&
      !needsEarly(id)
    )
      continue;
    const dedupeKey = cardJobKey(id);
    jobs.enqueue(ownerId, { kind: 'recap_pictures', bookId, chapterId, targetId: id, dedupeKey });
  }
};

/** Recaps of earlier versions repeat pictures, and most were made before the main characters had one. */
const spreadAgain = (db: Db): void => {
  const owners = db.prepare<[], Id>('SELECT DISTINCT owner_id FROM recaps').pluck().all();
  for (const ownerId of owners) spreadPictures(db, ownerId);
};

/** Picture work that an update or an earlier stop left open. Call it once at the start, before the queue. */
export const resumePictureWork = async (services: Services): Promise<void> => {
  removeOrnaments(services.db);
  tidyCaptions(services.db);
  await fillPalettes(services);
  openForSearch(services.db);
  openForReview(services);
  searchAgain(services);
  releaseWaiting(services.db);
  judgeAgain(services);
  drawCardsAgain(services);
  spreadAgain(services.db);
  mainCardsFirst(services.db);
};
