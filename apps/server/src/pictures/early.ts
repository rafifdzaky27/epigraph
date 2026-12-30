import { readFile } from 'node:fs/promises';
import { type Card, type Id, now, type RecapBody } from '@epigraph/shared';
import { rulesOf } from '../ai-modes';
import { type Db, nextRev, transact } from '../db/index';
import { setDeps, visibleRow } from '../db/visible';
import { POSITION } from '../db/visible-sql';
import type { JobRun } from '../jobs/index';
import { asOfChapter } from '../pipeline/context';
import { captionFrom } from '../pipeline/text';
import type { PictureWish } from '../pipeline/wishes';
import { drawingEngineOf, type Services } from '../services';
import { checkPictures, USABLE_FIT, type Verdict } from './check';
import { readChaptersOf, type Subject, subjectOf } from './subject';

/**
 * Pictures are often found while the reader is far in the book, and need every chapter that they were judged with.
 * Here they are judged once more by somebody who has come only as far as the card or the recap. What tells that
 * reader nothing new then needs only those chapters.
 */

/** Raise it when more pictures would pass, for one more try. */
export const EARLY_VERSION = 1;

/** So many pictures of one card are judged. */
const MAX_JUDGED = 4;

/** The first chapter in which the reader sees the card. */
export const firstChapterOf = (db: Db, ownerId: Id, cardId: Id): Id | null => {
  const card = visibleRow(db, ownerId, 'card', cardId)?.data;
  const bookId =
    card &&
    db.prepare<[Id], Id>('SELECT book_id FROM chapters WHERE id = ?').pluck().get(card.latestChapterId);
  if (!bookId) return null;
  const chapters = readChaptersOf(db, ownerId, bookId).map(({ id }) => id);
  // More chapters never hide a card, so half of the rest can be left out each time.
  let [from, to] = [0, chapters.length - 1];
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    const isThere = asOfChapter(
      db,
      ownerId,
      chapters[middle] as Id,
      () => visibleRow(db, ownerId, 'card', cardId) !== null,
    );
    if (isThere) to = middle;
    else from = middle + 1;
  }
  return chapters[from] ?? null;
};

const cardIn = (db: Db, ownerId: Id, cardId: Id, chapterId: Id): Card | undefined =>
  asOfChapter(db, ownerId, chapterId, () => visibleRow(db, ownerId, 'card', cardId)?.data);

/** True for a card with a picture that the reader did not see yet when they met it, and nobody tried to change that. */
export const wantsEarlyPicture = (db: Db, ownerId: Id, cardId: Id): boolean => {
  const isOpen = db
    .prepare<[number, Id], 1>(
      `SELECT 1 FROM cards c LEFT JOIN early_pictures e ON e.card_id = c.id AND e.version = ?
       WHERE c.id = ? AND e.card_id IS NULL AND c.user_hero_removed = 0
         AND (c.hero_image_id IS NOT NULL OR c.user_hero_image_id IS NOT NULL)`,
    )
    .pluck()
    .get(EARLY_VERSION, cardId);
  const first = isOpen && firstChapterOf(db, ownerId, cardId);
  if (!first) return false;
  const bookId = db.prepare<[Id], Id>('SELECT book_id FROM chapters WHERE id = ?').pluck().get(first);
  return rulesOf(db, bookId ?? null).drawsForStart && !cardIn(db, ownerId, cardId, first)?.heroImageId;
};

export const rememberEarly = (db: Db, cardId: Id): void => {
  db.prepare(
    `INSERT INTO early_pictures (card_id, version, tried_at) VALUES (?, ?, ?)
     ON CONFLICT DO UPDATE SET version = excluded.version, tried_at = excluded.tried_at`,
  ).run(cardId, EARLY_VERSION, now());
};

/** After a card lost a picture, it may have none for its first chapters again. */
export const forgetEarly = (db: Db, cardId: Id): void => {
  db.prepare('DELETE FROM early_pictures WHERE card_id = ?').run(cardId);
};

interface Stored {
  id: Id;
  sha256: string;
  origin: 'ai' | 'fanart';
  description: string | null;
  page: string | null;
}

const storedPicture = (db: Db, imageId: Id): Stored | undefined =>
  db
    .prepare<[Id], Stored>(
      `SELECT i.id, f.sha256, i.origin, i.description, i.source_url AS page FROM images i
       JOIN files f ON f.id = i.screen_file_id
       WHERE i.id = ? AND i.origin IN ('ai', 'fanart') AND i.doubtful = 0 AND i.deleted_at IS NULL`,
    )
    .get(imageId);

/** Lets a picture be seen from the chapters of a verdict on. Its old words may tell of later ones, so they go. */
const openEarlier = (db: Db, ownerId: Id, picture: Stored, { description, chapterIds }: Verdict): number =>
  transact(db, () => {
    const rev = nextRev(db, ownerId);
    setDeps(db, 'image', picture.id, chapterIds);
    db.prepare('UPDATE images SET description = ?, rev = ? WHERE id = ?').run(description, rev, picture.id);
    db.prepare(
      'UPDATE cards SET rev = ? WHERE id IN (SELECT card_id FROM card_images WHERE image_id = ?)',
    ).run(rev, picture.id);
    const recaps = db
      .prepare<[Id, Id], { id: Id; body: string }>(
        `SELECT id, body FROM recaps WHERE owner_id = ? AND instr(body, ?) > 0`,
      )
      .all(ownerId, picture.id);
    const save = db.prepare('UPDATE recaps SET body = ?, rev = ? WHERE id = ?');
    for (const recap of recaps) {
      const body = JSON.parse(recap.body) as RecapBody;
      const blocks = body.blocks.map((block) => {
        const hasOldWords =
          block.type === 'picture' &&
          block.imageId === picture.id &&
          block.caption === captionFrom(picture.description ?? '');
        return hasOldWords && description ? { ...block, caption: captionFrom(description) } : block;
      });
      save.run(JSON.stringify({ ...body, blocks }), rev, recap.id);
    }
    return rev;
  });

/** Judges pictures of a subject by what the reader knew at its time, and opens those that tell nothing new. */
const judgeEarly = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  imageIds: Id[],
): Promise<boolean> => {
  const { db, files, events } = services;
  let isAnyOpen = false;
  const pictures = imageIds.flatMap((id) => storedPicture(db, id) ?? []);
  for (const origin of ['fanart', 'ai'] as const) {
    const group = pictures.filter((picture) => picture.origin === origin);
    const toCheck = await Promise.all(
      group.map(async ({ sha256, page }) => ({
        data: await readFile(files.path(sha256)),
        title: null,
        ...(page && { page }),
      })),
    );
    const judge = origin === 'ai' ? { ...services, engine: drawingEngineOf(services) } : services;
    const options = { signal: run.signal, isProven: true };
    const verdicts = await checkPictures(judge, run.ownerId, subject, toCheck, options);
    for (const [index, picture] of group.entries()) {
      const verdict = verdicts[index];
      if (verdict?.verdict !== 'safe' || verdict.fit < USABLE_FIT || !verdict.description) continue;
      events.publish(run.ownerId, { type: 'sync', rev: openEarlier(db, run.ownerId, picture, verdict) });
      isAnyOpen = true;
    }
  }
  return isAnyOpen;
};

/** What a drawing for the first chapter of a card may use. Null when one of its pictures can be seen there. */
export const openPictureOfCard = async (
  services: Services,
  run: JobRun,
  cardId: Id,
): Promise<{ subject: Subject; card: Card } | null> => {
  const { db } = services;
  if (!wantsEarlyPicture(db, run.ownerId, cardId)) return null;
  const until = firstChapterOf(db, run.ownerId, cardId);
  const today = visibleRow(db, run.ownerId, 'card', cardId)?.data;
  if (!until || !today) return null;
  const then = asOfChapter(db, run.ownerId, until, () => ({
    subject: { ...subjectOf(db, run.ownerId, { type: 'card', cardId }), until },
    card: visibleRow(db, run.ownerId, 'card', cardId)?.data,
  }));
  if (!then.card) return null;
  const isUsable = db
    .prepare<[Id, Id, number], 1>(
      'SELECT 1 FROM card_images WHERE card_id = ? AND image_id = ? AND (fit IS NULL OR fit >= ?)',
    )
    .pluck();
  const pictures = [
    ...new Set([
      today.heroImageId,
      ...today.images.flatMap(({ imageId, role }) => (role === 'gallery' ? imageId : [])),
    ]),
  ].flatMap((id) => (id && isUsable.get(cardId, id, USABLE_FIT) ? [id] : []));
  if (await judgeEarly(services, run, then.subject, pictures.slice(0, MAX_JUDGED))) return null;
  return { subject: then.subject, card: then.card };
};

/** True when a picture needs a chapter after this one. */
const needsLater = (db: Db, imageId: Id, chapterId: Id): boolean =>
  db
    .prepare<{ imageId: Id; chapterId: Id }, 1>(
      `SELECT 1 FROM deps d JOIN chapters ch ON ch.id = d.chapter_id JOIN books b ON b.id = ch.book_id
       WHERE d.entity = 'image' AND d.entity_id = :imageId AND ${POSITION} > (
         SELECT ${POSITION} FROM chapters ch JOIN books b ON b.id = ch.book_id WHERE ch.id = :chapterId)`,
    )
    .pluck()
    .get({ imageId, chapterId }) !== undefined;

/** Wishes whose picture stands in the recap, but is hidden from a reader who has only come to its chapter. */
export const lateWishes = (
  db: Db,
  recap: { id: Id; chapterId: Id },
  body: RecapBody,
  wishes: PictureWish[],
  { withTried = false } = {},
): PictureWish[] => {
  const isEdited = db
    .prepare<[Id, Id], 1>('SELECT 1 FROM recap_edits WHERE recap_id = ? AND block_id = ?')
    .pluck();
  return wishes.filter(({ blockId, early }) => {
    if (early === EARLY_VERSION && !withTried) return false;
    const block = body.blocks.find(({ id }) => id === blockId);
    if (block?.type !== 'picture' || isEdited.get(recap.id, blockId)) return false;
    return needsLater(db, block.imageId, recap.chapterId);
  });
};

/** Opens the late pictures of a recap that tell nothing new in its chapter. */
export const openPicturesOfWishes = async (
  services: Services,
  run: JobRun,
  body: RecapBody,
  late: PictureWish[],
  subjectOfWish: (wish: PictureWish) => Subject,
  /** Keeps the marks, because a limit can stop the job before its end. */
  save: () => void,
): Promise<void> => {
  for (const wish of late) {
    run.signal.throwIfAborted();
    const block = body.blocks.find(({ id }) => id === wish.blockId);
    if (block?.type !== 'picture') continue;
    await judgeEarly(services, run, subjectOfWish(wish), [block.imageId]);
    wish.early = EARLY_VERSION;
    save();
  }
};
