import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  ApiError,
  type Id,
  JOB_MAX_ATTEMPTS,
  MAX_RECAP_VISUALS,
  newId,
  type PictureBlock,
  type RecapBody,
} from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { visibleIds, visibleRow } from '../db/visible';
import { parseEpub } from '../epub/index';
import { JobError, type JobHandler, type JobRun } from '../jobs/index';
import { areTicked } from '../pipeline/evidence';
import { type PictureWish, pictureWishes } from '../pipeline/wishes';
import type { Services } from '../services';
import { cardJobKey, cardsWithoutPicture, cardWishes, leastShown, mainCardsFirst } from './card-wishes';
import { checkPictures } from './check';
import { drawCard } from './generate';
import { distance } from './prepare';
import { beginRequest, finishRequest, isRepeated } from './requests';
import { type FoundPicture, findFanArt, SAME_PICTURE, storeFanArt } from './search';
import { addToCard, storeImage, storePrepared } from './store';
import { type Subject, subjectOf, wishSubject } from './subject';

const SEARCH_LIMIT = 16;
const WISH_LIMIT = 6;
/** As many as one call of the AI checks. */
const CARD_BATCH = 8;
/** Pictures that a recap gets when enough can be found. */
const ENOUGH = 2;
/** Each card without a stored picture costs a search and a check by the AI. */
const MAX_CARD_TRIES = 4;
/** More pictures of one card, so that not every recap shows the same. */
const KEEP_FOR_CARD = 3;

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
  const ofCard = card && leastShown(db, run.ownerId, card, (id) => show(id) !== null);
  if (ofCard) return ofCard;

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

/** Adds pictures to the gallery. A card without a picture shows the first, unless the reader removed it. */
const giveToCard = (db: Db, ownerId: Id, cardId: Id, imageIds: readonly Id[]): number =>
  transact(db, () => {
    const rev = nextRev(db, ownerId);
    for (const imageId of imageIds) addToCard(db, ownerId, { cardId, imageId, role: 'gallery' }, rev);
    db.prepare(
      `UPDATE cards SET hero_image_id = ?
       WHERE id = ? AND owner_id = ? AND hero_image_id IS NULL AND user_hero_removed = 0`,
    ).run(imageIds[0], cardId, ownerId);
    return rev;
  });

/**
 * Fan art that can be the face of a card: safe, and not the face of another card already. A group picture would
 * otherwise stand for everyone in it, and the reader could not tell them apart.
 */
const facesFor = (db: Db, ownerId: Id, cardId: Id, found: FoundPicture[]): FoundPicture[] => {
  const taken = db
    .prepare<[Id, Id], string>(
      `SELECT i.phash FROM cards c JOIN images i ON i.id = coalesce(c.user_hero_image_id, c.hero_image_id)
       WHERE c.owner_id = ? AND c.id <> ? AND i.phash IS NOT NULL AND i.deleted_at IS NULL`,
    )
    .pluck()
    .all(ownerId, cardId);
  return found.filter(
    ({ verdict, picture }) =>
      verdict === 'safe' && !taken.some((phash) => distance(phash, picture.phash) <= SAME_PICTURE),
  );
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
  const { cardId } = wish;
  const safe = cardId
    ? facesFor(db, run.ownerId, cardId, found).slice(0, KEEP_FOR_CARD)
    : found.filter((item) => item.verdict === 'safe').slice(0, 1);
  const stored: Id[] = [];
  for (const item of safe) stored.push(await storeFanArt(services, run.ownerId, recap.bookId, item));
  const [imageId] = stored;
  if (!imageId) return { imageId: null, left: found.length };
  if (cardId) giveToCard(db, run.ownerId, cardId, stored);
  return { imageId, left: 0 };
};

const BLOCKED_MS = 30 * 60_000;

/** Cards without fan art that wait for the image service. After a restart they are searched once more. */
const waitForDrawing = new Set<Id>();

/** What the book says most about has the most fan art, and much of that shows later books. So look further. */
const MAIN_FACTS = 10;
const LOOK_AT = { main: 48, other: 16 };

/** Goes through the results of one set of words after the other until there is fan art that fits the card. */
const fanArtOfCard = async (
  run: JobRun,
  services: Services,
  subject: Subject,
  cardId: Id,
  factCount: number,
): Promise<FoundPicture[]> => {
  const lookAt = factCount >= MAIN_FACTS ? LOOK_AT.main : LOOK_AT.other;
  const seen = new Set<string>();
  for (const query of [subject.query, ...(subject.otherQueries ?? [])]) {
    try {
      const options = { limit: CARD_BATCH, signal: run.signal, query, seen };
      for (let looked = 0; looked < lookAt; looked += CARD_BATCH) {
        const before = seen.size;
        const found = await findFanArt(services, run.ownerId, subject, options);
        const faces = facesFor(services.db, run.ownerId, cardId, found);
        if (faces.length > 0) return faces.slice(0, KEEP_FOR_CARD);
        if (seen.size === before) break;
      }
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'search_blocked') throw error;
      // Nobody waits for this picture, so it can come whenever the search works again.
      const waitUntil = new Date(Date.now() + BLOCKED_MS).toISOString();
      throw new JobError('search_blocked', { waitUntil });
    }
  }
  return [];
};

/** The first picture of a card: safe fan art, or, only when no search finds any, one drawn from its facts. */
const illustrateCard = async (run: JobRun, services: Services, cardId: Id): Promise<void> => {
  const { db, events, config } = services;
  const card = visibleRow(db, run.ownerId, 'card', cardId)?.data;
  if (!card || card.heroImageId) return;
  const subject = subjectOf(db, run.ownerId, { type: 'card', cardId });
  const found =
    config.pictures.searxngUrl && !waitForDrawing.has(cardId)
      ? await fanArtOfCard(run, services, subject, cardId, card.facts.length)
      : [];
  const stored: Id[] = [];
  for (const item of found) {
    stored.push(await storeFanArt(services, run.ownerId, subject.bookId, item));
  }
  if (stored.length === 0) {
    waitForDrawing.add(cardId);
    const drawn = await drawCard(services, run, subject, card.facts);
    waitForDrawing.delete(cardId);
    if (!drawn) return;
    const image = {
      bookId: subject.bookId,
      origin: 'ai' as const,
      alwaysVisible: false,
      doubtful: false,
      chapterId: null,
      deps: drawn.chapterIds,
      description: drawn.description,
      artist: null,
      sourceName: null,
      sourceUrl: null,
    };
    stored.push(await storePrepared(services, run.ownerId, image, drawn.picture));
  }
  events.publish(run.ownerId, { type: 'sync', rev: giveToCard(db, run.ownerId, cardId, stored) });
};

/** Ornaments above chapters are small, or come back in other chapters. */
const MIN_ILLUSTRATION = 300;

/** Full illustrations that the book itself has in this chapter. */
const illustrationsOf = (db: Db, ownerId: Id, recap: RecapRow): Id[] =>
  db
    .prepare<{ chapterId: Id; ownerId: Id; side: number }, Id>(
      `SELECT i.id FROM images i
       WHERE i.owner_id = :ownerId AND i.chapter_id = :chapterId AND i.origin = 'book'
         AND i.deleted_at IS NULL AND min(i.width, i.height) >= :side
         AND NOT EXISTS (SELECT 1 FROM images o
           WHERE o.book_id = i.book_id AND o.origin = 'book' AND o.id <> i.id AND o.phash = i.phash)
       ORDER BY i.id`,
    )
    .pluck()
    .all({ ownerId, chapterId: recap.chapterId, side: MIN_ILLUSTRATION })
    .filter((id) => visibleRow(db, ownerId, 'image', id)?.data.blurOnly === false);

/** A recap is complete without its pictures, so only problems that pass stop the job. */
const isWorthWaiting = (error: unknown, run: JobRun): boolean => {
  if (run.signal.aborted || !(error instanceof JobError)) return true;
  if (['usage_limit', 'login_required', 'access_denied', 'cancelled'].includes(error.reason ?? ''))
    return true;
  const passes = error.retry || error.reason === 'temporary' || error.reason === 'timed_out';
  return passes && run.attempt < JOB_MAX_ATTEMPTS;
};

interface Placed {
  wish: PictureWish;
  imageId: Id;
}

const placePictures = (
  db: Db,
  ownerId: Id,
  recapId: Id,
  placed: Placed[],
  /** All that were tried. A picture is found again by its wish, and a card without a result is not tried twice. */
  wishes: PictureWish[],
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
    db.prepare("UPDATE recaps SET body = ?, wishes = ?, pictures_state = 'done', rev = ? WHERE id = ?").run(
      JSON.stringify({ ...body, blocks, doubtfulPictures: left }),
      JSON.stringify(wishes),
      rev,
      recapId,
    );
    return rev;
  });

/**
 * Handles `recap_pictures`. First the wishes of the recap, then illustrations of the chapter, then the cards it
 * names, until there are enough. Takes stored pictures, those of the book, or safe fan art. Afterwards each card
 * of the recap without a picture gets a job of the same kind, with the card as its target.
 */
export const runRecapPicturesJob: JobHandler = async (run, services) => {
  const { db, events, jobs } = services;
  if (run.targetId && visibleRow(db, run.ownerId, 'card', run.targetId)) {
    return illustrateCard(run, services, run.targetId);
  }
  const recap = db
    .prepare<[Id | null, Id], RecapRow>(
      `SELECT x.id, x.book_id AS bookId, x.chapter_id AS chapterId FROM recaps x
       JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       WHERE x.id = ? AND x.owner_id = ? AND x.pictures_state = 'searching'`,
    )
    .get(run.targetId, run.ownerId);
  // It rests on other chapters too. The next tick of one of them starts the job again.
  const visibleRecap = () => (recap ? visibleRow(db, run.ownerId, 'recap', recap.id)?.data : undefined);
  const body = visibleRecap()?.body;
  if (!recap || !visibleRecap()) return;
  const placed: Placed[] = [];
  const inPlace = new Set(body?.blocks.map((block) => block.id));
  const wishes = pictureWishes(db, run.ownerId, recap.id);
  let left = body?.doubtfulPictures ?? 0;

  /** False when the recap was hidden meanwhile. */
  const fill = async (
    wish: PictureWish,
    find: (used: ReadonlySet<Id>) => Promise<{ imageId: Id | null; left: number }>,
  ): Promise<{ left: number; ended: boolean } | null> => {
    run.signal.throwIfAborted();
    // Without this picture the recap is complete too.
    if (!areTicked(db, run.ownerId, wish.deps)) return { left: 0, ended: false };
    try {
      const found = await find(new Set(placed.map(({ imageId }) => imageId)));
      if (found.imageId) placed.push({ wish, imageId: found.imageId });
      return { left: found.left, ended: true };
    } catch (error) {
      if (error instanceof JobError && error.reason === 'cancelled' && !run.signal.aborted) {
        if (!visibleRecap()) return null;
        // Only a chapter of the known facts was unticked. The next try does not use it.
        throw new JobError(error.code, { reason: 'cancelled', retry: true });
      }
      if (isWorthWaiting(error, run)) throw error;
      return { left: 0, ended: false };
    }
  };

  for (const wish of wishes.filter(({ blockId }) => !inPlace.has(blockId))) {
    const result = await fill(wish, async (used) => {
      const stored = await storedPicture(services, run, recap, wish, used);
      return stored ? { imageId: stored, left: 0 } : fanArtFor(services, run, recap, wish);
    });
    if (!result) return;
    left += result.left;
  }

  const visuals = body?.blocks.filter((block) => block.type !== 'text') ?? [];
  const pictures = visuals.flatMap((block) => (block.type === 'picture' ? block.imageId : []));
  const room = () => MAX_RECAP_VISUALS - visuals.length - placed.length;
  const isUsed = (id: Id) => pictures.includes(id) || placed.some((item) => item.imageId === id);
  const lastBlock = body?.blocks.at(-1);
  if (lastBlock) {
    for (const imageId of illustrationsOf(db, run.ownerId, recap)) {
      if (room() <= 0 || isUsed(imageId)) continue;
      const wish: PictureWish = {
        blockId: newId(),
        afterBlockId: lastBlock.id,
        subject: 'scene',
        cardId: null,
        caption: 'An illustration in this chapter',
        search: '',
        deps: [],
      };
      placed.push({ wish, imageId });
    }
  }

  if (body) {
    let searches = 0;
    for (const wish of cardWishes(db, run.ownerId, body, wishes)) {
      if (pictures.length + placed.length >= ENOUGH || room() <= 0) break;
      const card = wish.cardId ? visibleRow(db, run.ownerId, 'card', wish.cardId)?.data : null;
      const isClear = (id: Id) =>
        !isUsed(id) && visibleRow(db, run.ownerId, 'image', id)?.data.blurOnly === false;
      const imageId = card ? leastShown(db, run.ownerId, card, isClear) : null;
      if (!imageId) {
        if (!services.config.pictures.searxngUrl || searches >= MAX_CARD_TRIES) continue;
        searches += 1;
      }
      const result = await fill(wish, async () =>
        imageId ? { imageId, left: 0 } : fanArtFor(services, run, recap, wish),
      );
      if (!result) return;
      // Nobody asked for these, so the reader is not told about the ones that may be spoilers.
      if (result.ended) wishes.push(wish);
    }
  }
  const rev = placePictures(db, run.ownerId, recap.id, placed, wishes, left);
  if (rev !== null) events.publish(run.ownerId, { type: 'sync', rev });
  transact(db, () => {
    for (const cardId of cardsWithoutPicture(db, run.ownerId, body?.cardIds ?? [])) {
      jobs.enqueue(run.ownerId, {
        kind: 'recap_pictures',
        bookId: recap.bookId,
        chapterId: recap.chapterId,
        targetId: cardId,
        dedupeKey: cardJobKey(cardId),
      });
    }
    mainCardsFirst(db);
  });
  jobs.wake();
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
