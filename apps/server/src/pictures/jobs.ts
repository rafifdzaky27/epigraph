import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ApiError, type Id, JOB_MAX_ATTEMPTS, type PictureBlock, type RecapBody } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { visibleIds, visibleRow } from '../db/visible';
import { parseEpub } from '../epub/index';
import { JobError, type JobHandler, type JobRun } from '../jobs/index';
import { areTicked } from '../pipeline/evidence';
import { type PictureWish, pictureWishes } from '../pipeline/wishes';
import type { Services } from '../services';
import { checkPictures } from './check';
import { beginRequest, finishRequest, isRepeated } from './requests';
import { findFanArt, storeFanArt } from './search';
import { addToCard, storeImage } from './store';
import { subjectOf, wishSubject } from './subject';

const SEARCH_LIMIT = 16;
const WISH_LIMIT = 6;

/** Handles `picture_search`: search, download, check with the AI, store candidates. */
export const runSearchJob: JobHandler = async (run, services) => {
  const { db } = services;
  const request = beginRequest(services, run.ownerId, run.targetId);
  if (!request) return;
  const subject = subjectOf(db, run.ownerId, request.target);
  const found = await findFanArt(services, run.ownerId, subject, {
    limit: SEARCH_LIMIT,
    fresh: isRepeated(db, run.ownerId, request.id),
    signal: run.signal,
  });
  await finishRequest(
    services,
    run.ownerId,
    request.id,
    found.map((item) => ({
      picture: item.picture,
      origin: 'fanart',
      doubtful: item.verdict !== 'safe',
      closeToReference: false,
      description: item.description,
      artist: item.artist,
      source_name: item.sourceName,
      source_url: item.sourceUrl,
      chapterIds: item.chapterIds,
    })),
  );
};

interface RecapRow {
  id: Id;
  bookId: Id;
  chapterId: Id;
}

/** A picture of the card, or a fitting one of the book that this chapter unlocked. */
const storedPicture = async (
  services: Services,
  run: JobRun,
  recap: RecapRow,
  wish: PictureWish,
  used: ReadonlySet<Id>,
): Promise<Id | null> => {
  const { db, files } = services;
  const show = (id: Id) => {
    const image = visibleRow(db, run.ownerId, 'image', id)?.data;
    return image && !image.blurOnly && !used.has(id) ? image : null;
  };
  const card = wish.cardId ? visibleRow(db, run.ownerId, 'card', wish.cardId)?.data : null;
  const ofCard = [card?.heroImageId, ...(card?.images ?? []).map((item) => item.imageId)];
  for (const id of ofCard) if (id && show(id)) return id;

  const ofChapter = (visibleIds(db, run.ownerId, recap.bookId).image ?? [])
    .flatMap((id) => show(id) ?? [])
    .filter((image) => image.origin === 'book' && image.chapterId === recap.chapterId)
    .slice(0, WISH_LIMIT);
  if (ofChapter.length === 0) return null;
  const path = db.prepare<[Id | null], string>('SELECT sha256 FROM files WHERE id = ?').pluck();
  const pictures = await Promise.all(
    ofChapter.map(async (image) => ({
      data: await readFile(files.path(path.get(image.files.screen) ?? '')),
      title: image.description,
    })),
  );
  const subject = wishSubject(db, run.ownerId, recap, wish);
  const verdicts = await checkPictures(services, run.ownerId, subject, pictures, { signal: run.signal });
  return ofChapter.find((_, index) => verdicts[index]?.verdict === 'safe')?.id ?? null;
};

/** Safe fan art for one wish. `left` counts pictures that may be spoilers. */
const fanArtFor = async (
  services: Services,
  run: JobRun,
  recap: RecapRow,
  wish: PictureWish,
): Promise<{ imageId: Id | null; left: number }> => {
  const { db, config } = services;
  if (!config.pictures.searxngUrl) return { imageId: null, left: 0 };
  const subject = wishSubject(db, run.ownerId, recap, wish);
  const found = await findFanArt(services, run.ownerId, subject, { limit: WISH_LIMIT, signal: run.signal });
  const safe = found.find((item) => item.verdict === 'safe');
  if (!safe) return { imageId: null, left: found.length };
  const imageId = await storeFanArt(services, run.ownerId, recap.bookId, safe);
  const { cardId } = wish;
  if (cardId) {
    transact(db, () => {
      addToCard(db, run.ownerId, { cardId, imageId, role: 'gallery' }, nextRev(db, run.ownerId));
      // A card without a picture shows the first safe one, unless the reader removed it.
      db.prepare(
        `UPDATE cards SET hero_image_id = ?
         WHERE id = ? AND owner_id = ? AND hero_image_id IS NULL AND user_hero_removed = 0`,
      ).run(imageId, cardId, run.ownerId);
    });
  }
  return { imageId, left: 0 };
};

/** A recap is complete without its pictures, so only problems that pass stop the job. */
const isWorthWaiting = (error: unknown, run: JobRun): boolean => {
  if (run.signal.aborted || !(error instanceof JobError)) return true;
  if (['usage_limit', 'login_required', 'access_denied', 'cancelled'].includes(error.reason ?? ''))
    return true;
  const passes = error.retry || error.reason === 'temporary' || error.reason === 'timed_out';
  return passes && run.attempt < JOB_MAX_ATTEMPTS;
};

const placePictures = (
  db: Db,
  ownerId: Id,
  recapId: Id,
  placed: { wish: PictureWish; imageId: Id }[],
  left: number,
): number | null =>
  transact(db, () => {
    const json = db
      .prepare<[Id, Id], string>(
        "SELECT body FROM recaps WHERE id = ? AND owner_id = ? AND pictures_state = 'searching'",
      )
      .pluck()
      .get(recapId, ownerId);
    if (!json) return null;
    const body = JSON.parse(json) as RecapBody;
    const blocks = body.blocks.flatMap((block) => [
      block,
      ...placed
        .filter(({ wish }) => wish.afterBlockId === block.id)
        .map(
          ({ wish, imageId }): PictureBlock => ({
            type: 'picture',
            id: wish.blockId,
            imageId,
            caption: wish.caption,
            cardId: wish.cardId,
          }),
        ),
    ]);
    const rev = nextRev(db, ownerId);
    db.prepare("UPDATE recaps SET body = ?, pictures_state = 'done', rev = ? WHERE id = ?").run(
      JSON.stringify({ ...body, blocks, doubtfulPictures: left }),
      rev,
      recapId,
    );
    return rev;
  });

/** Handles `recap_pictures`: fills the picture wishes of one recap with stored, book or safe fan art. */
export const runRecapPicturesJob: JobHandler = async (run, services) => {
  const { db, events } = services;
  const recap = db
    .prepare<[Id | null, Id], RecapRow>(
      `SELECT x.id, x.book_id AS bookId, x.chapter_id AS chapterId FROM recaps x
       JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       WHERE x.id = ? AND x.owner_id = ? AND x.pictures_state = 'searching'`,
    )
    .get(run.targetId, run.ownerId);
  // It rests on other chapters too. The next tick of one of them starts the job again.
  const isVisible = () => recap !== undefined && visibleRow(db, run.ownerId, 'recap', recap.id) !== null;
  if (!recap || !isVisible()) return;
  const placed: { wish: PictureWish; imageId: Id }[] = [];
  let left = 0;
  for (const wish of pictureWishes(db, run.ownerId, recap.id)) {
    run.signal.throwIfAborted();
    // Without this picture the recap is complete too.
    if (!areTicked(db, run.ownerId, wish.deps)) continue;
    try {
      const used = new Set(placed.map(({ imageId }) => imageId));
      const stored = await storedPicture(services, run, recap, wish, used);
      const found = stored ? { imageId: stored, left: 0 } : await fanArtFor(services, run, recap, wish);
      left += found.left;
      if (found.imageId) placed.push({ wish, imageId: found.imageId });
    } catch (error) {
      if (error instanceof JobError && error.reason === 'cancelled' && !run.signal.aborted) {
        if (!isVisible()) return;
        // Only a chapter of the known facts was unticked. The next try does not use it.
        throw new JobError(error.code, { reason: 'cancelled', retry: true });
      }
      if (isWorthWaiting(error, run)) throw error;
    }
  }
  const rev = placePictures(db, run.ownerId, recap.id, placed, left);
  if (rev !== null) events.publish(run.ownerId, { type: 'sync', rev });
};

/** Handles `book_images`: stores the pictures of an imported EPUB. Each one is hidden until its chapter. */
export const runBookImagesJob: JobHandler = async (run, services) => {
  const { db, files } = services;
  const book = db
    .prepare<[Id | null, Id], { id: Id; sha256: string }>(
      'SELECT id, file_sha256 AS sha256 FROM books WHERE id = ? AND owner_id = ? AND deleted_at IS NULL',
    )
    .get(run.bookId, run.ownerId);
  if (!book) return;
  const { images } = await parseEpub(files.path(book.sha256));
  // The reader may have left out the chapter in which the picture stands. Then the next one unlocks it.
  const chapterAt = db
    .prepare<[Id, number], Id>(
      'SELECT id FROM chapters WHERE book_id = ? AND included = 1 AND ord >= ? ORDER BY ord LIMIT 1',
    )
    .pluck();
  const isStored = db.prepare(
    `SELECT 1 FROM images i JOIN files f ON f.id = i.original_file_id
     WHERE i.book_id = ? AND i.origin = 'book' AND i.chapter_id = ? AND f.sha256 = ?`,
  );
  for (const image of images) {
    run.signal.throwIfAborted();
    if (image.isCover || image.chapterOrd === null) continue;
    const chapterId = chapterAt.get(book.id, image.chapterOrd);
    const sha256 = createHash('sha256').update(image.data).digest('hex');
    // After a power loss the job starts again and goes on where it was.
    if (!chapterId || isStored.get(book.id, chapterId, sha256)) continue;
    try {
      await storeImage(services, run.ownerId, {
        bookId: book.id,
        origin: 'book',
        data: image.data,
        alwaysVisible: false,
        doubtful: false,
        chapterId,
        deps: [chapterId],
        description: image.alt?.trim().slice(0, 500) || null,
        artist: null,
        sourceName: null,
        sourceUrl: null,
      });
    } catch (error) {
      // One damaged picture must not hold back the others. A full disk has to be tried again.
      if (!(error instanceof ApiError)) throw error;
    }
  }
};
