import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  ApiError,
  type Card,
  type Id,
  JOB_MAX_ATTEMPTS,
  MAX_RECAP_VISUALS,
  newId,
  type PictureBlock,
  type RecapBody,
  sureNames,
} from '@epigraph/shared';
import { rulesOf } from '../ai-modes';
import { holdsName } from '../db/holds-name';
import { type Db, nextRev, transact } from '../db/index';
import { visibleIds, visibleRow } from '../db/visible';
import { parseEpub } from '../epub/index';
import { JobError, type JobHandler, type JobRun, leaveRoomThisWeek } from '../jobs/index';
import { areTicked } from '../pipeline/evidence';
import { planOutdated } from '../pipeline/outdated';
import { captionFrom } from '../pipeline/text';
import {
  DRAWING_VERSION,
  DRAWN_WITHOUT_WORLD,
  JUDGE_VERSION,
  type PictureWish,
  pictureWishes,
  SEARCH_VERSION,
} from '../pipeline/wishes';
import { drawingEngineOf, type Services } from '../services';
import {
  cardJobKey,
  cardsWithoutPicture,
  hasPoorDrawing,
  mainCardsFirst,
  rememberUndrawn,
} from './card-wishes';
import { checkPictures, USABLE_FIT } from './check';
import {
  forgetEarly,
  lateWishes,
  openPictureOfCard,
  openPicturesOfWishes,
  rememberEarly,
  wantsEarlyPicture,
} from './early';
import { drawCard, drawMoment } from './generate';
import { judgeFinds } from './judge-again';
import { fitsWorld } from './looks';
import { createNamedTest } from './named';
import { oldDrawings } from './old-drawings';
import { removeOrnaments } from './ornaments';
import { painterOf } from './painter';
import { isLiked } from './ratings';
import { nameIn, recapsOf, spreadPictures } from './recap-pictures';
import { beginRequest, finishRequest, isRepeated } from './requests';
import { isAmong, paintingOf, paintingsNear } from './same';
import { type FoundPicture, findFanArt, lookAgain, storeFanArt } from './search';
import {
  forgetSearch,
  refusedAddresses,
  rememberRefused,
  rememberSearch,
  wantsSearch,
} from './search-memory';
import { addToCard, storeImage, storePrepared } from './store';
import { inTimeOf, MAIN_FACTS, type Subject, subjectOf, wishSubject } from './subject';

const SEARCH_LIMIT = 16;
const WISH_LIMIT = 6;
/** For each set of words. Few artists paint a moment, so it takes more pictures to find one than for a card. */
const MOMENT_LIMIT = 16;
/** As many as one call of the AI checks. */
const CARD_BATCH = 8;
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
    look: 'main',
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

/** An illustration of this chapter that shows what the recap wishes. */
const bookPicture = async (
  services: Services,
  run: JobRun,
  recap: RecapRow,
  wish: PictureWish,
  used: ReadonlySet<Id>,
): Promise<Id | null> => {
  const { db, files } = services;
  const ofChapter = (visibleIds(db, run.ownerId, recap.bookId).image ?? [])
    .flatMap((id) => visibleRow(db, run.ownerId, 'image', id)?.data ?? [])
    .filter((image) => image.origin === 'book' && image.chapterId === recap.chapterId)
    .filter((image) => !image.blurOnly && !used.has(image.id))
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
  return (
    ofChapter.find((_, index) => {
      const verdict = verdicts[index];
      return verdict?.verdict === 'safe' && verdict.fit >= USABLE_FIT;
    })?.id ?? null
  );
};

/** The best stored picture of the place, creature or thing that a wish is about. */
const pictureOfCard = (db: Db, ownerId: Id, recap: RecapRow, cardId: Id | null, used: ReadonlySet<Id>) => {
  const all = recapsOf(db, ownerId, recap.bookId);
  const here = all.recaps.find(({ id }) => id === recap.id);
  if (!here || !cardId) return null;
  return all.inTimeOfRecap(here, () => {
    const card = all.cardOf(cardId);
    const picture = card ? all.pick(card, here) : null;
    return picture && !used.has(picture.imageId) ? picture : null;
  });
};

/** False when a recap nearby shows the picture already. */
const isFreeFor = (db: Db, ownerId: Id, recap: RecapRow, imageId: Id): boolean => {
  const all = recapsOf(db, ownerId, recap.bookId);
  const here = all.recaps.find(({ id }) => id === recap.id);
  return here !== undefined && all.placesOf(imageId).every((place) => all.isFar(here, place));
};

/** What stands for a wish. A picture that was searched for it keeps the caption of the wish. */
interface Found {
  imageId: Id | null;
  /** Pictures that may be spoilers. */
  left: number;
  /** What it shows, when that is not quite what the recap asked for. */
  caption?: string;
  isSearched?: boolean;
}

interface Given {
  imageId: Id;
  /** Null for a drawing, which was made for the card. */
  fit: number | null;
}

/**
 * Adds pictures to the gallery, best first. The card shows the first when it has none or a worse one, unless
 * the reader removed it.
 */
const giveToCard = (db: Db, ownerId: Id, cardId: Id, given: readonly Given[]): number =>
  transact(db, () => {
    const rev = nextRev(db, ownerId);
    for (const { imageId, fit } of given) {
      addToCard(db, ownerId, { cardId, imageId, role: 'gallery', fit }, rev);
    }
    db.prepare(
      `UPDATE cards SET hero_image_id = :imageId
       WHERE id = :cardId AND owner_id = :ownerId AND user_hero_removed = 0
         AND (hero_image_id IS NULL OR :fit > (SELECT x.fit FROM card_images x
           WHERE x.card_id = cards.id AND x.image_id = cards.hero_image_id)
           OR EXISTS (SELECT 1 FROM images i WHERE i.id = cards.hero_image_id AND i.origin = 'ai'))`,
    ).run({ imageId: given[0]?.imageId ?? null, fit: given[0]?.fit ?? null, cardId, ownerId });
    return rev;
  });

/**
 * True when the description of a picture names another character and not this card. The AI that wrote it saw who
 * is there, also where its verdict was too kind.
 */
const describesAnother = (db: Db, ownerId: Id, cardId: Id, description: string | null): boolean => {
  if (!description) return false;
  const names = db
    .prepare<[Id], { cardId: Id; name: string }>(
      `SELECT DISTINCT n.card_id AS cardId, n.name FROM card_names n JOIN cards c ON c.id = n.card_id
       WHERE c.owner_id = ? AND c.kind = 'character' AND c.deleted_at IS NULL`,
    )
    .all(ownerId);
  const isNamed = (own: boolean) =>
    names.some(({ cardId: id, name }) => {
      if ((id === cardId) !== own) return false;
      return sureNames({ name, aliases: [], kind: 'character' }).some((text) => holdsName(description, text));
    });
  const kind = db.prepare<[Id], string>('SELECT kind FROM cards WHERE id = ?').pluck().get(cardId);
  return kind === 'character' && !isNamed(true) && isNamed(false);
};

/** Prints that a shop photographed in a room, sheets with many small views, and maps. None shows a card clearly. */
const NO_PORTRAIT =
  /\b(framed|posters?|art prints?|stickers?|mugs?|t-shirts?|product photo|mock-?up|(character|model|reference) sheet|a map of)\b/i;

const isMistaken = (db: Db, ownerId: Id, cardId: Id, description: string | null): boolean =>
  NO_PORTRAIT.test(description ?? '') || describesAnother(db, ownerId, cardId, description);

/** The faces of other cards. A group picture would otherwise stand for everyone in it. */
const facesOfOthers = (db: Db, ownerId: Id, cardId: Id): string[] =>
  db
    .prepare<[Id, Id], string>(
      `SELECT i.phash FROM cards c JOIN images i ON i.id = coalesce(c.user_hero_image_id, c.hero_image_id)
       WHERE c.owner_id = ? AND c.id <> ? AND i.phash IS NOT NULL AND i.deleted_at IS NULL`,
    )
    .pluck()
    .all(ownerId, cardId);

/** Fan art that can be the face of a card, best first: safe, surely the subject and pleasant to look at. */
const facesFor = (db: Db, ownerId: Id, cardId: Id, found: FoundPicture[]): FoundPicture[] =>
  found
    .filter(
      ({ verdict, fit, description }) =>
        verdict === 'safe' && fit >= USABLE_FIT && !isMistaken(db, ownerId, cardId, description),
    )
    .sort((a, b) => b.fit - a.fit);

/** Fan art of the moment that a recap tells about. Goes on with wider words until one shows it well. */
const fanArtFor = async (
  services: Services,
  run: JobRun,
  recap: RecapRow,
  wish: PictureWish,
  used: ReadonlySet<Id>,
): Promise<Found> => {
  const { db, config } = services;
  if (!config.pictures.searxngUrl) return { imageId: null, left: 0 };
  const subject = wishSubject(db, run.ownerId, recap, wish);
  const seen = new Set<string>();
  /** The small model let these through, and the main one has not seen them. */
  const waiting: FoundPicture[] = [];
  const usable: FoundPicture[] = [];
  let left = 0;
  const sort = (found: FoundPicture[], into: FoundPicture[]) => {
    left += found.filter((item) => item.verdict === 'doubtful').length;
    into.push(...found.filter((item) => item.verdict === 'safe' && item.fit >= USABLE_FIT));
  };
  const judge = async () =>
    sort(await lookAgain(services, run.ownerId, subject, waiting, { signal: run.signal }), usable);
  const { otherQueries } = rulesOf(db, recap.bookId);
  for (const query of new Set([subject.query, ...(subject.otherQueries ?? []).slice(0, otherQueries)])) {
    const options = {
      limit: MOMENT_LIMIT,
      signal: run.signal,
      queries: [query],
      seen,
      look: 'first',
    } as const;
    sort(await findFanArt(services, run.ownerId, subject, options), waiting);
    // A weak picture waits until all words were tried, because the next ones may find a better one.
    if (!waiting.some((item) => item.fit >= GOOD_FIT)) continue;
    await judge();
    if (usable.some((item) => item.fit >= GOOD_FIT)) break;
  }
  if (usable.length === 0) await judge();
  const near = usable.length > 0 ? await paintingsNear(services, run.ownerId, recap, wish.blockId) : [];
  for (const item of usable.sort((a, b) => b.fit - a.fit).slice(0, KEEP_FOR_CARD)) {
    const painting = await paintingOf(item.picture.thumb);
    if (await isAmong(painting, near)) continue;
    const imageId = await storeFanArt(services, run.ownerId, recap.bookId, item);
    if (used.has(imageId) || wish.refused?.includes(imageId)) continue;
    if (!isFreeFor(db, run.ownerId, recap, imageId)) continue;
    // The words of the wish are true only for a picture of this very moment.
    const caption = item.fit === 5 ? wish.caption : (item.description ?? wish.caption);
    return { imageId, left: 0, isSearched: true, caption };
  }
  return { imageId: null, left };
};

const BLOCKED_MS = 30 * 60_000;

/** Pictures for each search. What the book says most about has the most fan art, much of it of later books. */
const LOOK_AT = { main: 24, other: 16 };
/** For the main characters the search goes on until a picture is good, for the others until it is usable. */
const GOOD_FIT = 4;
const goalOf = (factCount: number) => (factCount >= MAIN_FACTS ? GOOD_FIT : USABLE_FIT);

/**
 * Looks for fan art until some fits the card. Best first. For a main character the results of one set of words
 * after the other. Of a minor one there is little, so only results that name it are looked at at all.
 */
const fanArtOfCard = async (
  run: JobRun,
  services: Services,
  subject: Subject,
  card: Card,
): Promise<FoundPicture[]> => {
  const { db } = services;
  const isMain = card.facts.length >= MAIN_FACTS;
  const lookAt = isMain ? LOOK_AT.main : LOOK_AT.other;
  const others = isMain ? rulesOf(db, run.bookId).otherQueries : undefined;
  const words = [subject.query, ...(subject.otherQueries ?? []).slice(0, others)];
  const options = {
    limit: CARD_BATCH,
    signal: run.signal,
    seen: new Set(refusedAddresses(db, card)),
    taken: facesOfOthers(db, run.ownerId, card.id),
    onRefused: (address: string, isFinal: boolean) => rememberRefused(db, card, address, isFinal),
    ...(card.kind === 'character' &&
      !isMain && { keep: createNamedTest(db, run.ownerId, subject.bookId, card) }),
  };
  const goal = goalOf(card.facts.length);
  /** The small model let these through, and the main one has not seen them. */
  const waiting: FoundPicture[] = [];
  const faces: FoundPicture[] = [];
  const judge = async () => {
    const judged = await lookAgain(services, run.ownerId, subject, waiting, options);
    faces.push(...facesFor(db, run.ownerId, card.id, judged));
    faces.sort((a, b) => b.fit - a.fit);
  };
  for (const queries of isMain ? words.map((query) => [query]) : [words]) {
    try {
      for (let looked = 0; looked < lookAt; looked += CARD_BATCH) {
        const before = options.seen.size;
        const found = await findFanArt(services, run.ownerId, subject, {
          ...options,
          queries,
          look: 'first',
        });
        waiting.push(...facesFor(db, run.ownerId, card.id, found));
        if (waiting.some(({ fit }) => fit >= goal)) await judge();
        if ((faces[0]?.fit ?? 0) >= goal) return faces.slice(0, KEEP_FOR_CARD);
        if (options.seen.size === before) break;
      }
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'search_blocked') throw error;
      // Nobody waits for this picture, so it can come whenever the search works again.
      const waitUntil = new Date(Date.now() + BLOCKED_MS).toISOString();
      throw new JobError('search_blocked', { waitUntil });
    }
  }
  if (faces.length === 0) await judge();
  return faces.slice(0, KEEP_FOR_CARD);
};

interface Kept {
  imageId: Id;
  fit: number | null;
  sha256: string;
}

/** Fan art that the app itself gave to a card. What the reader chose or removed is not touched. */
const fanArtGivenTo = (db: Db, cardId: Id): Kept[] =>
  db
    .prepare<{ cardId: Id }, Kept>(
      `SELECT x.image_id AS imageId, x.fit, f.sha256 FROM card_images x
       JOIN images i ON i.id = x.image_id JOIN files f ON f.id = i.screen_file_id
       JOIN cards c ON c.id = x.card_id
       WHERE x.card_id = :cardId AND x.role = 'gallery' AND i.origin = 'fanart' AND i.deleted_at IS NULL
         AND c.user_hero_image_id IS NOT i.id
         AND NOT EXISTS (SELECT 1 FROM picture_candidates p WHERE p.screen_file_id = i.screen_file_id)`,
    )
    .all({ cardId });

/** Takes pictures from a card, except liked ones, and shows the best of the others, also in the recaps. */
const takeFromCard = (
  { db, shownDb = db }: Pick<Services, 'db' | 'shownDb'>,
  ownerId: Id,
  cardId: Id,
  given: readonly Id[],
): number => {
  const rev = transact(db, () => {
    const imageIds = given.filter((id) => !isLiked(db, id));
    const next = nextRev(db, ownerId);
    const drop = db.prepare('DELETE FROM card_images WHERE card_id = ? AND image_id = ?');
    for (const imageId of imageIds) drop.run(cardId, imageId);
    const best = db
      .prepare<[Id], Id>(
        `SELECT image_id FROM card_images WHERE card_id = ? AND role = 'gallery' AND (fit IS NULL OR fit >= ${USABLE_FIT})
         ORDER BY fit IS NULL, fit DESC, created_at LIMIT 1`,
      )
      .pluck()
      .get(cardId);
    db.prepare(
      `UPDATE cards SET rev = :rev, hero_image_id = CASE
         WHEN hero_image_id IN (SELECT value FROM json_each(:gone)) THEN :best ELSE hero_image_id END
       WHERE id = :cardId AND owner_id = :ownerId`,
    ).run({ rev: next, gone: JSON.stringify(imageIds), best: best ?? null, cardId, ownerId });
    if (!best) forgetSearch(db, cardId);
    forgetEarly(db, cardId);
    return next;
  });
  return spreadPictures(shownDb, ownerId) ?? rev;
};

/** Takes away stored fan art whose own description names another character or a kind of picture that is no portrait. Needs no AI. True when any was. */
export const removeMistaken = (db: Db, ownerId: Id, cardId: Id): boolean => {
  const description = db.prepare<[Id], string | null>('SELECT description FROM images WHERE id = ?').pluck();
  const wrong = fanArtGivenTo(db, cardId)
    .filter(({ imageId }) => isMistaken(db, ownerId, cardId, description.get(imageId) ?? null))
    .map(({ imageId }) => imageId);
  if (wrong.length > 0) takeFromCard({ db }, ownerId, cardId, wrong);
  return wrong.length > 0;
};

/** Judges the fan art that a card got before its fit was asked, and takes away what shows somebody else. */
const judgeKept = async (run: JobRun, services: Services, subject: Subject, cardId: Id): Promise<void> => {
  const { db, files, events } = services;
  const open = fanArtGivenTo(db, cardId).filter(({ fit }) => fit === null);
  if (open.length === 0) return;
  const title = db.prepare<[Id], string | null>('SELECT description FROM images WHERE id = ?').pluck();
  const pictures = await Promise.all(
    open.map(async ({ imageId, sha256 }) => ({
      data: await readFile(files.path(sha256)),
      title: title.get(imageId) ?? null,
    })),
  );
  const verdicts = await checkPictures(services, run.ownerId, subject, pictures, { signal: run.signal });
  const save = db.prepare('UPDATE card_images SET fit = ? WHERE card_id = ? AND image_id = ?');
  transact(db, () => {
    for (const [index, { imageId }] of open.entries()) save.run(verdicts[index]?.fit ?? 1, cardId, imageId);
  });
  const wrong = open.flatMap(({ imageId }, index) => {
    const verdict = verdicts[index];
    const texts = [title.get(imageId) ?? null, verdict?.description ?? null];
    const isRight =
      verdict?.verdict === 'safe' && !texts.some((text) => isMistaken(db, run.ownerId, cardId, text));
    return isRight ? [] : [imageId];
  });
  if (wrong.length === 0) return;
  events.publish(run.ownerId, { type: 'sync', rev: takeFromCard(services, run.ownerId, cardId, wrong) });
};

/**
 * The picture of a card: safe fan art, or, only when no search finds any, one drawn from its facts. A card that
 * has fan art of unknown or poor quality is judged and searched once more, and keeps it until something better
 * is there.
 */
const illustrateCard = async (run: JobRun, services: Services, cardId: Id): Promise<void> => {
  const { db, events, config } = services;
  const painter = painterOf(services);
  const find = () => visibleRow(db, run.ownerId, 'card', cardId)?.data;
  if (!find()) return;
  const subject = subjectOf(db, run.ownerId, { type: 'card', cardId });
  await judgeKept(run, services, subject, cardId);
  const card = find();
  if (!card) return;
  const kept = fanArtGivenTo(db, cardId);
  const hero = kept.find(({ imageId }) => imageId === card.heroImageId);
  const isWanted = wantsSearch(db, card);
  // Fan art that is good enough stays, and so does a picture of the book or the choice of the reader. A drawing
  // makes room for fan art.
  const isReplaced = cardsWithoutPicture(db, run.ownerId, [cardId]).length > 0;
  const isPoorlyDrawn = () => hasPoorDrawing(db, cardId, painter);
  if (
    card.heroImageId &&
    !isReplaced &&
    !isPoorlyDrawn() &&
    (!hero || (hero.fit ?? 0) >= goalOf(card.facts.length))
  )
    return;
  // A card that only waits for its drawing was searched before.
  const { searchFrom, drawFrom } = rulesOf(db, run.bookId);
  const isKnownEnough = card.facts.length >= searchFrom;
  const isSearched = config.pictures.searxngUrl !== null && isKnownEnough && (isWanted || hero !== undefined);
  const extra = card.facts.length < MAIN_FACTS;
  if (isSearched) leaveRoomThisWeek(services, { extra });
  const found = isSearched ? await fanArtOfCard(run, services, subject, card) : [];
  if (isSearched) rememberSearch(db, card);
  const stored: Given[] = [];
  for (const item of found) {
    stored.push({ imageId: await storeFanArt(services, run.ownerId, subject.bookId, item), fit: item.fit });
  }
  if (stored.length > 0) {
    const rev = giveToCard(db, run.ownerId, cardId, stored);
    events.publish(run.ownerId, {
      type: 'sync',
      rev: spreadPictures(services.shownDb ?? db, run.ownerId) ?? rev,
    });
  }
  const poor = kept.filter(({ fit }) => (fit ?? 0) < USABLE_FIT).map(({ imageId }) => imageId);
  if (poor.length > 0) {
    events.publish(run.ownerId, { type: 'sync', rev: takeFromCard(services, run.ownerId, cardId, poor) });
  }
  const old = find()?.heroImageId;
  if ((old && !isPoorlyDrawn()) || card.facts.length < drawFrom) return;

  leaveRoomThisWeek({ db, engine: drawingEngineOf(services) }, { extra });
  const drawn = await drawCard(services, run, subject, card);
  if (!drawn) {
    if (painter) rememberUndrawn(db, cardId);
    return;
  }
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
    drawnBy: drawn.drawnBy,
  };
  const imageId = await storePrepared(services, run.ownerId, image, drawn.picture);
  const given = giveToCard(db, run.ownerId, cardId, [{ imageId, fit: null }]);
  const rev = old ? takeFromCard(services, run.ownerId, cardId, [old]) : given;
  events.publish(run.ownerId, {
    type: 'sync',
    rev: spreadPictures(services.shownDb ?? db, run.ownerId) ?? rev,
  });
};

/**
 * Gives a card a picture that can be seen from the first chapter with this card on, for somebody who begins the
 * book again: one that it has already, or else a drawing made from what that chapter tells.
 */
const givePictureForStart = async (run: JobRun, services: Services, cardId: Id): Promise<void> => {
  const { db, events } = services;
  if (!wantsEarlyPicture(db, run.ownerId, cardId)) return;
  leaveRoomThisWeek(services, { extra: true });
  const start = await openPictureOfCard(services, run, cardId);
  if (start && painterOf(services)) {
    const { subject, card } = start;
    const drawn = await drawCard(services, run, subject, card);
    if (drawn) {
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
        drawnBy: drawn.drawnBy,
      };
      const imageId = await storePrepared(services, run.ownerId, image, drawn.picture);
      // The present picture stays the face of the card. This one shows while that one is hidden.
      const rev = transact(db, () => {
        const next = nextRev(db, run.ownerId);
        addToCard(db, run.ownerId, { cardId, imageId, role: 'gallery' }, next);
        return next;
      });
      events.publish(run.ownerId, { type: 'sync', rev });
    }
  }
  rememberEarly(db, cardId);
};

const heroOf = (db: Db, ownerId: Id, cardId: Id): Id | null =>
  visibleRow(db, ownerId, 'card', cardId)?.data.heroImageId ?? null;

/**
 * A card that the reader knows already gets its picture from what they have read. One from a chapter that is only
 * prepared would be hidden, and could take the place of the one they see.
 */
const forCard = ({ shownDb, ...services }: Services, ownerId: Id, cardId: Id): Services => {
  if (!shownDb) return services;
  return visibleRow(shownDb, ownerId, 'card', cardId)
    ? { ...services, db: shownDb }
    : { ...services, shownDb };
};

/** A job of a card finds its picture, and the next one makes sure that it can be seen from the first chapter on. */
const runCardJob = async (run: JobRun, services: Services, cardId: Id): Promise<void> => {
  const { db, jobs } = services;
  const before = heroOf(db, run.ownerId, cardId);
  await illustrateCard(run, services, cardId);
  if (heroOf(db, run.ownerId, cardId) === before) return givePictureForStart(run, services, cardId);
  if (!run.bookId || !run.chapterId || !wantsEarlyPicture(db, run.ownerId, cardId)) return;
  jobs.enqueue(run.ownerId, {
    kind: 'recap_pictures',
    bookId: run.bookId,
    chapterId: run.chapterId,
    targetId: cardId,
    dedupeKey: `early_picture:${cardId}`,
  });
  mainCardsFirst(db);
};

/** Cards whose picture was tried for a scene. Without this, each scene with them would try again. */
const triedFaces = new Set<Id>();

/**
 * Gives the people in a scene their pictures before the scene is drawn, because it shows them as they look there.
 */
const facesFirst = async (run: JobRun, services: Services, subject: Subject): Promise<void> => {
  const { db } = services;
  const painter = painterOf(services);
  if (!painter?.drawsFromPortraits) return;
  for (const cardId of visibleIds(db, run.ownerId, subject.bookId).card ?? []) {
    const card = visibleRow(db, run.ownerId, 'card', cardId)?.data;
    if (card?.kind !== 'character' || triedFaces.has(cardId) || !nameIn(card, subject.name)) continue;
    const isMissing = !card.heroImageId || hasPoorDrawing(db, cardId, painter);
    const isLate = () => !inTimeOf(db, run.ownerId, subject, () => heroOf(db, run.ownerId, cardId));
    if (!isMissing && !(isLate() && wantsEarlyPicture(db, run.ownerId, cardId))) continue;
    try {
      const own = forCard(services, run.ownerId, cardId);
      if (isMissing) await illustrateCard(run, own, cardId);
      if (isLate()) await givePictureForStart(run, own, cardId);
      triedFaces.add(cardId);
    } catch (error) {
      run.signal.throwIfAborted();
      const isHeld =
        error instanceof JobError && (error.code === 'picture_quota' || isWorthWaiting(error, run));
      if (!(error instanceof JobError) || isHeld) throw error;
      // The scene can be drawn without this portrait too. The words tell how people look.
    }
  }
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

/** A drawing of a moment, made from words of the recap that passed its checks. */
const drawingFor = async (
  services: Services,
  run: JobRun,
  recap: RecapRow,
  wish: PictureWish,
  drawing: string,
): Promise<Found> => {
  const subject = wishSubject(services.db, run.ownerId, recap, wish);
  let drawn: Awaited<ReturnType<typeof drawMoment>>;
  try {
    await facesFirst(run, services, subject);
    drawn = await drawMoment(services, run, subject, drawing);
  } catch (error) {
    // The fan art of this recap is worth more than a second try now. After a restart the drawing is due again.
    const isBroken = error instanceof JobError && error.code === 'generation_unavailable';
    if (isBroken) return { imageId: null, left: 0 };
    throw error;
  }
  wish.drawnBy = painterOf(services)?.name;
  if (!drawn) return { imageId: null, left: 0 };
  const image = {
    bookId: recap.bookId,
    origin: 'ai' as const,
    alwaysVisible: false,
    doubtful: false,
    chapterId: null,
    deps: drawn.chapterIds,
    description: drawn.description,
    artist: null,
    sourceName: null,
    sourceUrl: null,
    drawnBy: drawn.drawnBy,
  };
  const imageId = await storePrepared(services, run.ownerId, image, drawn.picture);
  wish.drawn = DRAWING_VERSION;
  return { imageId, left: 0, isSearched: true };
};

interface Placed {
  wish: PictureWish;
  imageId: Id;
  caption: string;
}

const placePictures = (
  db: Db,
  ownerId: Id,
  recapId: Id,
  placed: Placed[],
  /** All that were tried. A picture is found again by its wish, and a card without a result is not tried twice. */
  wishes: PictureWish[],
  left: number,
  state: 'done' | 'searching',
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
    const again = new Map(
      placed.map(({ wish, imageId, caption }) => [wish.blockId, { imageId, caption: captionFrom(caption) }]),
    );
    const inPlace = new Set(body.blocks.map(({ id }) => id));
    const blocks = body.blocks.flatMap((block) => [
      block.type === 'picture' ? { ...block, ...again.get(block.id) } : block,
      ...placed
        .filter(({ wish }) => wish.afterBlockId === block.id && !inPlace.has(wish.blockId))
        .map(
          ({ wish, imageId, caption }): PictureBlock => ({
            type: 'picture',
            id: wish.blockId,
            imageId,
            caption: captionFrom(caption),
            cardId: wish.cardId,
          }),
        ),
    ]);
    const rev = nextRev(db, ownerId);
    db.prepare('UPDATE recaps SET body = ?, wishes = ?, pictures_state = ?, rev = ? WHERE id = ?').run(
      JSON.stringify({ ...body, blocks, doubtfulPictures: left }),
      JSON.stringify(wishes),
      state,
      rev,
      recapId,
    );
    return rev;
  });

/**
 * Handles `recap_pictures`. First the wishes of the recap: a stored picture, one of the book, or safe fan art.
 * Then illustrations of the chapter, and when there is little to see, drawings of the wishes that nobody has
 * painted. Afterwards each card of the recap without a picture gets a job of the same kind, with the card as its
 * target.
 */
export const runRecapPicturesJob: JobHandler = async (run, services) => {
  const { db, events, jobs } = services;
  if (run.targetId && visibleRow(db, run.ownerId, 'card', run.targetId)) {
    return runCardJob(run, forCard(services, run.ownerId, run.targetId), run.targetId);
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
  const before = visibleRecap()?.body;
  if (!recap || !visibleRecap()) return;
  if (before) await judgeFinds(services, run, recap, before);
  const body = visibleRecap()?.body;
  const placed: Placed[] = [];
  const inPlace = new Set(body?.blocks.map((block) => block.id));
  const wishes = pictureWishes(db, run.ownerId, recap.id);
  const rules = rulesOf(db, recap.bookId);
  let left = body?.doubtfulPictures ?? 0;
  if (body) {
    const late = lateWishes(db, recap, body, wishes);
    const save = db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?');
    await openPicturesOfWishes(
      services,
      run,
      body,
      late,
      (wish) => wishSubject(db, run.ownerId, recap, wish),
      () => save.run(JSON.stringify(wishes), recap.id),
    );
  }
  /** Pictures that somebody who has only come to this chapter does not see. They explain nothing there. */
  const late = body ? lateWishes(db, recap, body, wishes, { withTried: true }) : [];

  /** Stores what there is so far. A drawing takes minutes, and a restart or an error must not lose it. */
  const save = (state: 'done' | 'searching') => {
    const rev = placePictures(db, run.ownerId, recap.id, placed, wishes, left, state);
    if (rev === null) return;
    events.publish(run.ownerId, {
      type: 'sync',
      rev: spreadPictures(services.shownDb ?? db, run.ownerId) ?? rev,
    });
  };

  /** Null when the recap was hidden meanwhile. */
  const fill = async (
    wish: PictureWish,
    find: (used: ReadonlySet<Id>) => Promise<Found>,
  ): Promise<{ left: number; ended: boolean } | null> => {
    run.signal.throwIfAborted();
    // Without this picture the recap is complete too.
    if (!areTicked(db, run.ownerId, wish.deps)) return { left: 0, ended: false };
    try {
      const found = await find(new Set(placed.map(({ imageId }) => imageId)));
      if (found.imageId) {
        placed.push({ wish, imageId: found.imageId, caption: found.caption ?? wish.caption });
        if (found.isSearched) {
          wish.found = found.imageId;
          wish.judged = JUDGE_VERSION;
        }
      }
      return { left: found.left, ended: true };
    } catch (error) {
      if (error instanceof JobError && error.reason === 'cancelled' && !run.signal.aborted) {
        if (!visibleRecap()) return null;
        // Only a chapter of the known facts was unticked. The next try does not use it.
        throw new JobError(error.code, { reason: 'cancelled', retry: true });
      }
      if (error instanceof JobError && error.code === 'picture_quota') throw error;
      if (isWorthWaiting(error, run)) throw error;
      return { left: 0, ended: false };
    }
  };

  // The first recaps asked for faces. Those stand in the list of people now.
  const open = wishes
    .filter(({ subject }) => subject !== 'character')
    .slice(0, rules.wishes)
    .filter(({ blockId }) => !inPlace.has(blockId));
  for (const wish of open.filter(({ searched }) => !searched)) {
    const result = await fill(wish, async (used) => {
      const ofBook = await bookPicture(services, run, recap, wish, used);
      if (ofBook) return { imageId: ofBook, left: 0, isSearched: true };
      const searched = await fanArtFor(services, run, recap, wish, used);
      const known = searched.imageId ? null : pictureOfCard(db, run.ownerId, recap, wish.cardId, used);
      if (!known) return searched;
      const caption = visibleRow(db, run.ownerId, 'image', known.imageId)?.data.description;
      return { imageId: known.imageId, left: searched.left, ...(caption && { caption }) };
    });
    if (!result) return;
    if (result.ended) wish.searched = SEARCH_VERSION;
    left += result.left;
    // Each search costs several looks, and a limit in the next one must not lose it.
    save('searching');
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
      placed.push({ wish, imageId, caption: wish.caption });
    }
  }

  if (placed.length > 0) save('searching');

  let noQuota: JobError | null = null;
  const explains = () =>
    wishes.filter((wish) => inPlace.has(wish.blockId) && !late.includes(wish)).length + fromWishes();
  const fromWishes = () => placed.filter(({ wish }) => wishes.includes(wish)).length;
  for (const wish of open) {
    if (noQuota || explains() >= rules.picturesPerRecap || room() <= 0) break;
    if (!wish.drawing || placed.some((item) => item.wish === wish)) continue;
    const { drawing } = wish;
    try {
      const result = await fill(wish, () => drawingFor(services, run, recap, wish, drawing));
      if (!result) return;
      save('searching');
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'picture_quota') throw error;
      noQuota = error;
    }
  }
  // A picture that tells of later chapters is a poor one here, when it is all that the recap has.
  const toReplace = explains() === 0 ? late.filter(({ drawing }) => drawing).slice(0, 1) : [];
  for (const wish of toReplace) {
    const { drawing } = wish;
    if (noQuota || !drawing) break;
    try {
      const result = await fill(wish, () => drawingFor(services, run, recap, wish, drawing));
      if (!result) return;
      save('searching');
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'picture_quota') throw error;
      noQuota = error;
    }
  }
  /** An old drawing that shows the right world costs only a look at it. */
  const isStillRight = async (wish: PictureWish): Promise<boolean> => {
    const block = body?.blocks.find(({ id }) => id === wish.blockId);
    if (block?.type !== 'picture' || wish.drawn !== DRAWN_WITHOUT_WORLD) return false;
    if (wish.drawnBy !== painterOf(services)?.name) return false;
    return fitsWorld(services, run, wishSubject(db, run.ownerId, recap, wish), block.imageId);
  };
  // A new drawing takes the place of an old one. When none comes out right, the old one stays.
  for (const wish of body ? oldDrawings(db, recap.id, body, wishes, painterOf(services)) : []) {
    const { drawing } = wish;
    if (noQuota || !drawing) break;
    try {
      const result = await fill(wish, async () =>
        (await isStillRight(wish))
          ? { imageId: null, left: 0 }
          : drawingFor(services, run, recap, wish, drawing),
      );
      if (!result) return;
      if (result.ended) wish.drawn = DRAWING_VERSION;
      save('searching');
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'picture_quota') throw error;
      noQuota = error;
    }
  }
  save(noQuota ? 'searching' : 'done');
  transact(db, () => {
    for (const cardId of cardsWithoutPicture(db, run.ownerId, body?.cardIds ?? [], rules.searchFrom)) {
      jobs.enqueue(run.ownerId, {
        kind: 'recap_pictures',
        bookId: recap.bookId,
        chapterId: recap.chapterId,
        targetId: cardId,
        dedupeKey: cardJobKey(cardId),
        isLast:
          services.shownDb !== undefined && !areTicked(services.shownDb, run.ownerId, [recap.chapterId]),
      });
    }
    mainCardsFirst(db);
    planOutdated(services);
  });
  jobs.wake();
  // What was found can be seen already. The drawing comes with the quota of the next day.
  if (noQuota) throw noQuota;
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
  removeOrnaments(db);
};
