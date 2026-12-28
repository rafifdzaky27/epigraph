import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  type Card,
  DRAWINGS_WAIT_FROM,
  GENERATED_PER_REQUEST,
  type Id,
  type Image,
  newId,
  now,
  type PictureTarget,
  SESSION_FOR_MANY_PICTURES,
} from '@epigraph/shared';
import { AI_LOGIC, rulesOf } from '../ai-modes';
import { type Db, nextRev, transact } from '../db/index';
import { promptContext, visibleRow } from '../db/visible';
import { hasManyPictures, JobError, type JobHandler, type JobRun, recordCall } from '../jobs/index';
import { drawingEngineOf, type Services } from '../services';
import { writeBrief } from './brief';
import { checkPictures, USABLE_FIT, type Verdict } from './check';
import { looksInText, looksOfCard, MAX_LOOKS, needsLooks, readLooksOfKinds } from './looks';
import { accountHeldUntil, drawsUntil, type Painter, painterOf, SHARE_FOR_READER } from './painter';
import { type Portrait, portraitsIn } from './portraits';
import { distance, type Prepared, preparePicture, smallJpeg } from './prepare';
import {
  countRequest,
  forgetRequest,
  nextRequestAt,
  noteRefusal,
  pictureQuota,
  refusedUntil,
  uncountRequest,
} from './quota';
import { complaintOf } from './ratings';
import {
  beginRequest,
  finishRequest,
  type NewCandidate,
  referencesOf,
  storeCandidate,
  visibleCandidates,
} from './requests';
import { findFanArt, storeFanArt } from './search';
import { addToCard } from './store';
import { chaptersOf, momentOf, requireTicked, type Subject, subjectOf, type VisualFact } from './subject';
import { type WorldFact, worldFor } from './world';

const REFERENCES = 2;
const REFERENCE_SIZE = 500;
/** For the face of somebody in a scene. */
const PORTRAIT_SIZE = 768;
/** The limits of an account may be this old before something is drawn. */
const LIMITS_MAX_AGE_MS = 3 * 60_000;
/** References that look alike make the result a copy of them. */
const DIFFERENT = 14;
const VERY_CLOSE = 10;
/** Of the daily requests, half are for pictures that the reader asks for. */
const KEPT_FOR_READER = 0.5;

/** So many facts about the world go into a picture that the reader asked for, which nobody puts into words first. */
const WORLD_IN_REQUEST = 6;

/** One request pays for four pictures and a card needs only one, so the next three cards are paid for. */
const paidDrawings = new Map<Id, number>();

/** The looks for a picture that the reader asked for. Never empty. */
const visualFacts = async (services: Services, run: JobRun, subject: Subject): Promise<VisualFact[]> => {
  const { db } = services;
  const facts = await looksInText(services, run, subject);
  if (facts.length > 0) return facts;
  // The text may describe very little. The facts of the card were checked against the book already.
  const card = promptContext(db, run.ownerId, subject.bookId).cards.find(({ id }) => id === subject.cardId);
  const stored = (card?.facts ?? []).map(({ text, deps }) => ({ text, deps }));
  if (stored.length > 0) return stored.slice(0, MAX_LOOKS);
  return [{ text: subject.name, deps: [...subject.chapterIds.slice(-1), ...subject.nameDeps] }];
};

const OPENING: Record<Subject['kind'], string> = {
  character: 'One person, shown from head to knees',
  place: 'A wide view of a place',
  group: 'A group of people together',
  creature: 'One creature, its whole body visible',
  object: 'One object, seen whole and close',
  term: 'One clear scene',
  scene: 'One clear scene',
  map: 'A view from high above over a landscape',
};

const MOMENTS = new Set<Subject['kind']>(['scene', 'place', 'group', 'term']);

/** Written in code, so that the image service gets only checked facts from the book. */
export const imagePrompt = (
  subject: Pick<Subject, 'kind'>,
  facts: string[],
  options: { references: number; anotherAngle: boolean; arePortraits?: boolean },
): string =>
  [
    `${OPENING[subject.kind]}.`,
    ...facts.map((fact) => (/[.!?]$/.test(fact) ? fact : `${fact}.`)),
    // Without this, a small model dresses people of any world in clothes of our time.
    ...(MOMENTS.has(subject.kind)
      ? ['Clothes, buildings and things all belong to the same world and age as this text, nothing newer.']
      : []),
    ...(options.anotherAngle ? ['Seen from a different side, with a different pose and light.'] : []),
    ...(options.references > 0
      ? [
          options.arePortraits
            ? 'The reference images only show how people look, in the order of their numbers in this text. Keep each face, hair, skin tone and build clearly recognisable, but give everybody a new pose, the clothes of this text and the same painterly style. When a reference is a cartoon, a comic or an anime drawing, paint that person as a real human being with natural proportions and a natural face. Everybody has ordinary human ears, eyes and hands unless this text says otherwise, also when a reference shows them differently.'
            : 'The reference images show the right shape and proportions of the subject. Keep those, but make a new composition and do not copy a reference.',
        ]
      : []),
    ...(subject.kind === 'character' || MOMENTS.has(subject.kind)
      ? ['Everybody is fully dressed in thick, opaque clothes.']
      : []),
    'Around and behind the subject paint only what this text tells of, and leave the rest plain. Unless this text tells of them there is no castle, no grand house, no church window, no coat of arms, no timbered or thatched cottage, no well, no leafy tree and no snow, also not far away.',
    'Painterly book illustration, detailed, natural light. No text, no watermark, no signature.',
  ].join(' ');

/** Clear fan art only, and two that look different. */
const pickTwo = <T extends { phash: string | null }>(pictures: T[]): T[] => {
  const picked: T[] = [];
  for (const picture of pictures) {
    const isNew = picked.every(
      ({ phash }) => !phash || !picture.phash || distance(phash, picture.phash) >= DIFFERENT,
    );
    if (picked.length < REFERENCES && isNew) picked.push(picture);
  }
  return picked;
};

/** Stored images to base the pictures on: from an earlier search, or from a new one. */
const findReferences = async (services: Services, run: JobRun, subject: Subject, key: Id): Promise<Id[]> => {
  const { db, config } = services;
  const { ownerId } = run;
  const lastSearch = db
    .prepare<[Id, Id], Id>(
      `SELECT s.id FROM picture_requests s JOIN picture_requests here ON here.id = ?
       WHERE s.owner_id = ? AND s.target_key = here.target_key AND s.kind = 'search' AND s.state = 'done'
       ORDER BY s.id DESC LIMIT 1`,
    )
    .pluck()
    .get(key, ownerId);
  if (lastSearch) {
    const safe = visibleCandidates(db, ownerId, lastSearch).filter((row) => row.doubtful === 0);
    const ids: Id[] = [];
    for (const row of pickTwo(safe)) ids.push(await storeCandidate(services, ownerId, row.id));
    return ids;
  }
  if (!config.pictures.searxngUrl) return [];
  let found: Awaited<ReturnType<typeof findFanArt>>;
  try {
    found = await findFanArt(services, ownerId, subject, { limit: 8, signal: run.signal });
  } catch (error) {
    // The book text alone is enough when the search does not work.
    if (error instanceof JobError && error.code === 'search_blocked') return [];
    throw error;
  }
  const safe = found.filter(({ verdict }) => verdict === 'safe');
  const ids: Id[] = [];
  for (const item of pickTwo(safe.map((entry) => ({ ...entry, phash: entry.picture.phash })))) {
    ids.push(await storeFanArt(services, ownerId, subject.bookId, item));
  }
  return ids;
};

const setReferences = ({ db, events }: Services, run: JobRun, requestId: Id, subject: Subject, ids: Id[]) => {
  const rev = transact(db, () => {
    const rev = nextRev(db, run.ownerId);
    db.prepare('DELETE FROM picture_references WHERE request_id = ?').run(requestId);
    const insert = db.prepare('INSERT INTO picture_references (request_id, image_id) VALUES (?, ?)');
    for (const imageId of ids) {
      insert.run(requestId, imageId);
      if (subject.cardId) {
        addToCard(db, run.ownerId, { cardId: subject.cardId, imageId, role: 'reference' }, rev);
      }
    }
    return rev;
  });
  events.publish(run.ownerId, { type: 'sync', rev });
};

const screenOf = ({ db, files }: Services, image: Image): Promise<Buffer> => {
  const sha256 = db
    .prepare<[Id | null], string>('SELECT sha256 FROM files WHERE id = ?')
    .pluck()
    .get(image.files.screen);
  if (!sha256) throw new Error('A clear picture has no file');
  return readFile(files.path(sha256));
};

/** Two at a time. One that fails is tried once more. `needs` are the chapters behind the prompt. */
const generateAll = async (
  services: Services,
  run: JobRun,
  request: { prompt: string; width: number; height: number; references: Uint8Array[] },
  needs: Id[],
  count: number = GENERATED_PER_REQUEST,
): Promise<Prepared[]> => {
  const painter = painterOf(services);
  if (!painter) throw new JobError('generation_unavailable');
  const pictures: Prepared[] = [];
  let quotaReached = false;
  const make = async () => {
    for (let attempt = 0; attempt < 2 && !quotaReached; attempt++) {
      requireTicked(services.db, run.ownerId, needs);
      const seed = randomInt(2 ** 31);
      const started = Date.now();
      const answer = await painter.draw({ ...request, seed }, run.signal);
      if (services.db.open) {
        recordCall(services.db, {
          ownerId: run.ownerId,
          jobId: run.id,
          bookId: run.bookId,
          engine: painter.name,
          task: 'drawing',
          tier: 'main',
          effort: null,
          failure: answer.ok ? null : answer.reason,
          usage: null,
          durationMs: Date.now() - started,
          windows: [],
        });
      }
      if (!answer.ok) {
        quotaReached ||= answer.reason === 'quota';
        continue;
      }
      const picture = await preparePicture(answer.data).catch(() => null);
      if (!picture) continue;
      pictures.push(picture);
      return;
    }
  };
  for (let left = count; left > 0; left -= 2) {
    await Promise.all(Array.from({ length: Math.min(left, 2) }, make));
  }
  // An account knows by itself until when it is used up.
  if (quotaReached && !painter.account()) noteRefusal(services);
  if (pictures.length === 0) {
    throw quotaReached
      ? new JobError('picture_quota')
      : new JobError('generation_unavailable', { retry: true });
  }
  return pictures;
};

/** Generated pictures are hidden when the check fails, because making them again would cost quota. */
const checkGenerated = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  pictures: Prepared[],
  references: Uint8Array[],
  needs: Id[],
  drawing: { order: string; looks?: string[]; world?: WorldFact[]; complaint?: string | null } | null = null,
): Promise<(Verdict | null)[]> => {
  try {
    const toCheck = pictures.map(({ screen }) => ({ data: screen, title: null }));
    const options = {
      references,
      needs,
      signal: run.signal,
      ...(drawing && { isDrawing: true, ...drawing }),
    };
    const byDrawer = { ...services, engine: drawingEngineOf(services) };
    return await checkPictures(byDrawer, run.ownerId, subject, toCheck, options);
  } catch (error) {
    run.signal.throwIfAborted();
    if (error instanceof JobError && error.reason !== 'cancelled') return pictures.map(() => null);
    throw error;
  }
};

interface Drawn {
  picture: Prepared;
  chapterIds: Id[];
  description: string | null;
  drawnBy: string;
}

interface Order {
  lines: string[];
  /** What the text says about looks and the card does not. The drawing is compared with it. */
  looks?: string[];
  needs: Id[];
  width: number;
  height: number;
}

/** Throws picture_quota while the account that draws is used up as far as this kind of picture may use it. */
const requireAccount = async (painter: Painter, share: number, session = share): Promise<void> => {
  await painter.refresh(LIMITS_MAX_AGE_MS);
  const account = painter.account();
  const waitUntil = account && accountHeldUntil(account, share, session);
  if (waitUntil) throw new JobError('picture_quota', { waitUntil });
};

/** The same for pictures that nobody waits for. */
const requireRoom = (services: Services, painter: Painter): Promise<void> => {
  const share = drawsUntil(services);
  const inParts = share <= DRAWINGS_WAIT_FROM && hasManyPictures(services.db);
  return requireAccount(painter, share, inParts ? Math.min(share, SESSION_FOR_MANY_PICTURES) : share);
};

/** A picture that the reader asked for in place of one that they disliked. */
export interface ForReader {
  complaint: string;
  /** Gets every try. What the check finds poor may be just what the reader wants, so they decide. */
  onTry(drawn: Drawn, verdict: Verdict | null): void;
}

const requireRoomFor = (services: Services, painter: Painter, reader: ForReader | null): Promise<void> =>
  reader ? requireAccount(painter, SHARE_FOR_READER) : requireRoom(services, painter);

/** Requests of a day that this kind of picture may use. */
const requestsFor = (services: Services, ownerId: Id, reader: ForReader | null): number =>
  Math.floor(pictureQuota(services, ownerId).limit * (reader ? 1 : 1 - KEPT_FOR_READER));

const noQuotaFor = (services: Services, ownerId: Id, reader: ForReader | null): JobError => {
  const share = requestsFor(services, ownerId, reader);
  return new JobError('picture_quota', { waitUntil: nextRequestAt(services, ownerId, share) });
};

/** How many pictures are paid for already. Without those and without quota it throws picture_quota. */
const requireQuota = (services: Services, ownerId: Id, reader: ForReader | null): number => {
  const { used } = pictureQuota(services, ownerId);
  const paid = paidDrawings.get(ownerId) ?? 0;
  const isUsedUp = paid === 0 && used >= requestsFor(services, ownerId, reader);
  if (refusedUntil(services.db) || isUsedUp) throw noQuotaFor(services, ownerId, reader);
  return paid;
};

/** One picture from the image service. Without quota it throws picture_quota with the time of the next one. */
const drawPaid = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  { lines, needs, width, height }: Order,
  painter: Painter,
  references: Uint8Array[],
  reader: ForReader | null,
): Promise<Prepared | undefined> => {
  const options = { references: references.length, anotherAngle: false, arePortraits: true };
  const request = { prompt: imagePrompt(subject, lines, options), width, height, references };
  if (painter.account()) {
    try {
      return (await generateAll(services, run, request, needs, 1))[0];
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'picture_quota') throw error;
      // The account has just said that it is used up, so this throws the time of the next try.
      await requireRoomFor(services, painter, reader);
      throw error;
    }
  }
  const paid = requireQuota(services, run.ownerId, reader);
  const token = `${run.id}:${subject.cardId ?? subject.name}`;
  if (paid === 0 && !countRequest(services, run.ownerId, token)) {
    throw noQuotaFor(services, run.ownerId, reader);
  }
  paidDrawings.set(run.ownerId, (paid || GENERATED_PER_REQUEST) - 1);
  try {
    return (await generateAll(services, run, request, needs, 1))[0];
  } catch (error) {
    if (error instanceof JobError && error.code === 'picture_quota') {
      if (paid === 0) uncountRequest(services, run.ownerId);
      paidDrawings.delete(run.ownerId);
      throw noQuotaFor(services, run.ownerId, reader);
    }
    if (error instanceof JobError && error.code === 'generation_unavailable') return undefined;
    throw error;
  } finally {
    forgetRequest(token);
  }
};

/** The words for the painter with the portraits they speak of. Null when a portrait was hidden meanwhile. */
const tell = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  order: Order,
  portraits: Portrait[],
  refusal: string | null,
  world: WorldFact[],
  complaint: string | null,
): Promise<{ order: Order; needs: Id[]; references: Uint8Array[] } | null> => {
  const brief = await writeBrief(services, run, subject, order.lines, portraits, refusal, world, complaint);
  const references = await Promise.all(
    brief.portraits.flatMap(({ imageId }) => {
      const image = visibleRow(services.db, run.ownerId, 'image', imageId)?.data;
      return image ? [screenOf(services, image).then((data) => smallJpeg(data, PORTRAIT_SIZE))] : [];
    }),
  );
  // The numbers of the others would be wrong.
  if (references.length < brief.portraits.length) return null;
  const needs = [...new Set([...order.needs, ...brief.deps])];
  return { order: { ...order, lines: [brief.text], needs }, needs, references };
};

/** Without this nobody could tell later why a third of all first drawings are refused. */
const rememberRefusal = (db: Db, run: JobRun, subject: Subject, { lines }: Order, verdict: Verdict): void => {
  db.prepare(
    `INSERT INTO refused_drawings
       (id, owner_id, book_id, card_id, subject, ordered, verdict, fit, reason, ai_logic, refused_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId(),
    run.ownerId,
    subject.bookId,
    subject.cardId,
    subject.name,
    lines.join(' '),
    verdict.verdict,
    verdict.fit,
    verdict.doubt,
    AI_LOGIC,
    now(),
  );
};

/** For a refusal that says nothing. A second drawing from the same words was never right. */
const WITHOUT_REASON =
  'It did not show clearly what it had to show, or it showed something that the facts do not tell.';

/**
 * One picture that nobody has painted, or null without the image service or when no try is both clearly safe and
 * drawn without a mistake. No picture is better than one that shows the wrong thing.
 */
const drawOne = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  order: Order,
  portraits: Portrait[],
  reader: ForReader | null,
): Promise<Drawn | null> => {
  const painter = painterOf(services);
  if (!painter || order.lines.length === 0) return null;
  // The words cost a call too, so they wait until something can be drawn.
  if (painter.account()) await requireRoomFor(services, painter, reader);
  else requireQuota(services, run.ownerId, reader);
  const complaint = reader?.complaint ?? null;
  const world = await worldFor(services, run, subject, [subject.name, ...order.lines].join(' '));
  const { drawingTries } = rulesOf(services.db, run.bookId);
  let refusal: string | null = null;
  let told = await tell(services, run, subject, order, portraits, null, world, complaint);
  for (let attempt = 0; attempt < drawingTries; attempt++) {
    // The same words lead to the same mistake.
    if (refusal) told = await tell(services, run, subject, order, portraits, refusal, world, complaint);
    if (!told) return null;
    const { needs, references } = told;
    const picture = await drawPaid(services, run, subject, told.order, painter, references, reader);
    if (!picture) return null;
    requireTicked(services.db, run.ownerId, needs);
    // A card is ordered with all its facts, of which the picture shows one.
    const ordered = {
      order: (subject.cardId === null ? order : told.order).lines.join(' '),
      ...(order.looks && { looks: order.looks }),
      world,
      complaint,
    };
    const [verdict] = await checkGenerated(services, run, subject, [picture], [], needs, ordered);
    const chapterIds = [...new Set([...needs, ...(verdict?.chapterIds ?? [])])];
    const description = verdict?.description ?? null;
    const drawn: Drawn = { picture, chapterIds, description, drawnBy: painter.name };
    reader?.onTry(drawn, verdict ?? null);
    if (!verdict) return null;
    if (verdict.verdict === 'safe' && verdict.fit >= USABLE_FIT) return drawn;
    rememberRefusal(services.db, run, subject, told.order, verdict);
    refusal = verdict.doubt ?? WITHOUT_REASON;
  }
  return null;
};

/**
 * A picture of a card for which nobody has drawn fan art, made from what the card says already. The summary goes
 * first: for a small part it is often the only place that tells how somebody looks or what rank they have.
 */
export const drawCard = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  { facts, summary, textDeps }: Pick<Card, 'facts' | 'summary' | 'textDeps'>,
  reader: ForReader | null = null,
): Promise<Drawn | null> => {
  const looks = looksOfCard(services.db, facts);
  const chosen = [...facts]
    .sort((a, b) => Number(looks.has(b.id)) - Number(looks.has(a.id)))
    .slice(0, MAX_LOOKS);
  const painter = painterOf(services);
  // Nothing is read for a drawing that has to wait.
  if (painter?.account()) await requireRoomFor(services, painter, reader);
  const fromText =
    painter && needsLooks(services.db, { facts }) ? await looksInText(services, run, subject) : [];
  const order = {
    lines: [summary.trim(), ...[...fromText, ...chosen].map((fact) => fact.text)].filter(Boolean),
    looks: fromText.map((fact) => fact.text),
    needs: [
      ...chaptersOf(subject),
      ...textDeps.summary,
      ...[...fromText, ...chosen].flatMap((fact) => fact.deps),
    ],
    width: 1024,
    height: 1024,
  };
  return drawOne(services, run, subject, order, [], reader);
};

/**
 * A moment of a recap that no artist has painted. `drawing` comes from the recap and was checked with it. People
 * look like the pictures of their cards, when the service can do that.
 */
export const drawMoment = async (
  services: Services,
  run: JobRun,
  subject: Subject,
  drawing: string,
  reader: ForReader | null = null,
): Promise<Drawn | null> => {
  const painter = painterOf(services);
  // Nothing is read for a drawing that has to wait.
  if (painter?.account()) {
    await requireRoomFor(services, painter, reader);
    if (rulesOf(services.db, run.bookId).drawFrom < Number.POSITIVE_INFINITY) {
      await readLooksOfKinds(services, run, subject, [subject.name, drawing].join(' '));
    }
  }
  const portraits = painter?.drawsFromPortraits
    ? portraitsIn(services.db, run.ownerId, subject, painter.name)
    : [];
  const order = { lines: [drawing], needs: chaptersOf(subject), width: 1344, height: 768 };
  return drawOne(services, run, subject, order, portraits, reader);
};

/** A drawing that only misses the subject gives nothing away, so the reader may see it and decide. */
const needsBlur = (verdict: Verdict | null | undefined): boolean =>
  !verdict || verdict.verdict === 'doubtful' || verdict.mayTell;

/** Up to two pictures in place of one that the reader disliked, drawn like the first one but with their words. */
const drawInstead = async (
  services: Services,
  run: JobRun,
  request: { id: Id; target: PictureTarget },
  complaint: string,
): Promise<void> => {
  const { db } = services;
  const { target } = request;
  const subject = subjectOf(db, run.ownerId, target);
  const good: NewCandidate[] = [];
  const poor: NewCandidate[] = [];
  const reader: ForReader = {
    complaint,
    onTry: ({ picture, chapterIds, description, drawnBy }, verdict) => {
      const isGood = verdict?.verdict === 'safe' && verdict.fit >= USABLE_FIT;
      (isGood ? good : poor).push({
        picture,
        origin: 'ai',
        doubtful: needsBlur(verdict),
        closeToReference: false,
        description,
        artist: null,
        source_name: null,
        source_url: null,
        chapterIds,
        drawnBy,
      });
    },
  };
  try {
    if (target.type === 'card') {
      const card = visibleRow(db, run.ownerId, 'card', target.cardId)?.data;
      if (card) await drawCard(services, run, subject, card, reader);
    } else {
      await drawMoment(services, run, subject, momentOf(db, run.ownerId, target) ?? subject.name, reader);
    }
  } catch (error) {
    run.signal.throwIfAborted();
    // One picture to choose from is better than none, and a new run would pay for it again.
    if (poor.length === 0) throw error;
  }
  const candidates = [...good, ...poor];
  if (candidates.length === 0) throw new JobError('generation_unavailable', { retry: true });
  await finishRequest(services, run.ownerId, request.id, candidates);
};

/** Handles `picture_generate`: visual facts, up to two safe references, four pictures. */
export const runGenerateJob: JobHandler = async (run, services) => {
  const { db } = services;
  const request = beginRequest(services, run.ownerId, run.targetId);
  if (!request) return;
  if (request.insteadOf) {
    const complaint = complaintOf(db, request.id);
    // The reader has kept the picture in the meantime, so nothing is drawn.
    if (!complaint) return finishRequest(services, run.ownerId, request.id, []);
    return drawInstead(services, run, request, complaint);
  }
  let isCounted = false;
  try {
    const painter = painterOf(services);
    const hasAccount = painter?.account() != null;
    if (painter && hasAccount) await requireAccount(painter, SHARE_FOR_READER);
    const subject = subjectOf(db, run.ownerId, request.target);
    const facts = await visualFacts(services, run, subject);
    const world = await worldFor(
      services,
      run,
      subject,
      [subject.name, ...facts.map(({ text }) => text)].join(' '),
    );
    const around = world.slice(0, WORLD_IN_REQUEST);
    const earlier = request.anotherAngleOf
      ? referencesOf(db, run.ownerId, request.anotherAngleOf).map((image) => image.id)
      : null;
    const ids = earlier ?? (await findReferences(services, run, subject, request.id));
    const references = ids
      .flatMap((id) => visibleRow(db, run.ownerId, 'image', id)?.data ?? [])
      .filter((image) => !image.blurOnly);
    setReferences(
      services,
      run,
      request.id,
      subject,
      references.map((image) => image.id),
    );
    const screens = await Promise.all(references.map((image) => screenOf(services, image)));

    if (!hasAccount) {
      if (!countRequest(services, run.ownerId, request.id)) throw new JobError('picture_quota');
      isCounted = true;
    }
    services.events.publish(run.ownerId, { type: 'status' });
    const prompt = imagePrompt(
      subject,
      [
        ...facts.map((fact) => fact.text),
        ...(around.length > 0 ? ['The world around it, where it can be seen'] : []),
        ...around.map(({ text }) => text),
      ],
      { references: references.length, anotherAngle: request.anotherAngleOf !== null },
    );
    const wide = request.target.type === 'book';
    const needs = [
      ...chaptersOf(subject),
      ...facts.flatMap((fact) => fact.deps),
      ...around.map(({ chapterId }) => chapterId),
      ...references.flatMap((image) => image.deps),
    ];
    const pictures = await generateAll(
      services,
      run,
      {
        prompt,
        width: wide ? 1344 : 1024,
        height: wide ? 768 : 1024,
        references: await Promise.all(screens.map((data) => smallJpeg(data, REFERENCE_SIZE))),
      },
      needs,
    );

    const verdicts = await checkGenerated(services, run, subject, pictures, screens, needs);
    const hashes = await Promise.all(screens.map(async (data) => (await preparePicture(data)).phash));
    const sources = [
      ...subject.chapterIds.slice(0, 1),
      ...subject.nameDeps,
      ...facts.flatMap((fact) => fact.deps),
      ...around.map(({ chapterId }) => chapterId),
      ...references.flatMap((image) => image.deps),
    ];
    const candidates = pictures.map((picture, index): NewCandidate => {
      const verdict = verdicts[index];
      const isCopy = hashes.some((hash) => distance(hash, picture.phash) <= VERY_CLOSE);
      return {
        picture,
        origin: 'ai',
        doubtful: needsBlur(verdict),
        closeToReference: isCopy || verdict?.closeToReference === true,
        description: verdict?.description ?? null,
        artist: null,
        source_name: null,
        source_url: null,
        chapterIds: [...new Set([...sources, ...(verdict?.chapterIds ?? [])])],
        ...(painter && { drawnBy: painter.name }),
      };
    });
    await finishRequest(services, run.ownerId, request.id, candidates);
  } catch (error) {
    const isRefused = error instanceof JobError && error.code === 'picture_quota' && refusedUntil(db);
    if (isRefused && isCounted) uncountRequest(services, run.ownerId);
    throw error;
  } finally {
    forgetRequest(request.id);
  }
};
