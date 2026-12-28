import { readFile } from 'node:fs/promises';
import {
  ApiError,
  type Id,
  type Image,
  newId,
  now,
  type PictureCandidate,
  type PictureComplaint,
  type PictureRequest,
  type PictureTarget,
} from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { visibleRow } from '../db/visible';
import { applyOps } from '../ops/index';
import type { Services } from '../services';
import { download } from './download';
import { painterOf } from './painter';
import { type Prepared, preparePicture } from './prepare';
import { nextRequestAt, pictureQuota } from './quota';
import { saveRating, touchInsteadOf } from './ratings';
import {
  addToCard,
  columnList,
  type ImageRow,
  insertImage,
  PICTURE_COLUMNS,
  type PictureColumns,
  storeFiles,
  storeImage,
  valueList,
} from './store';
import { subjectOf, targetKey } from './subject';

type Kind = PictureRequest['kind'];

interface RequestRow {
  id: Id;
  book_id: Id;
  kind: Kind;
  target: string;
  target_key: string;
  state: PictureRequest['state'];
  error: PictureRequest['error'];
  job_id: Id | null;
  instead_of: Id | null;
  created_at: string;
}

export interface CandidateRow extends PictureColumns {
  id: Id;
  request_id: Id;
  user_revealed_at: string | null;
  chapter_ids: string;
  image_id: Id | null;
}

/** The same rule as for stored pictures: every chapter behind the picture is ticked. */
const VISIBLE = `(
  json_array_length(c.chapter_ids) > 0 AND NOT EXISTS (
    SELECT 1 FROM json_each(c.chapter_ids) needed WHERE NOT EXISTS (
      SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = needed.value
    )
  )
)`;

export const visibleCandidates = (db: Db, ownerId: Id, requestId: Id): CandidateRow[] =>
  db
    .prepare<{ ownerId: Id; requestId: Id }, CandidateRow>(
      `SELECT c.* FROM picture_candidates c
       WHERE c.owner_id = :ownerId AND c.request_id = :requestId AND ${VISIBLE} ORDER BY c.ord`,
    )
    .all({ ownerId, requestId });

const isBlurOnly = (row: CandidateRow): boolean => row.doubtful === 1 && row.user_revealed_at === null;

const toCandidate = (row: CandidateRow): PictureCandidate => {
  const blurOnly = isBlurOnly(row);
  const clear = (value: string | null) => (blurOnly ? null : value);
  return {
    id: row.id,
    origin: row.origin,
    blurOnly,
    files: {
      blur: row.blur_file_id,
      thumb: clear(row.thumb_file_id),
      screen: clear(row.screen_file_id),
      original: clear(row.original_file_id),
    },
    description: clear(row.description),
    // It can be a piece of the title of the web page.
    artist: clear(row.artist),
    sourceName: row.source_name,
    // Web addresses often contain the title of a picture.
    sourceUrl: clear(row.source_url),
    width: row.width,
    height: row.height,
    closeToReference: row.close_to_reference === 1,
    imageId: row.image_id,
  };
};

const findRequest = (db: Db, ownerId: Id, requestId: Id): RequestRow => {
  const row = db
    .prepare<[Id, Id], RequestRow>('SELECT * FROM picture_requests WHERE id = ? AND owner_id = ?')
    .get(requestId, ownerId);
  if (!row) throw new ApiError('not_found');
  return row;
};

export const targetOf = (row: Pick<RequestRow, 'target'>): PictureTarget =>
  JSON.parse(row.target) as PictureTarget;

/** Pictures that a generation was based on, as far as the reader may see them. */
export const referencesOf = (db: Db, ownerId: Id, requestId: Id): Image[] =>
  db
    .prepare<[Id], Id>('SELECT image_id FROM picture_references WHERE request_id = ? ORDER BY image_id')
    .pluck()
    .all(requestId)
    .flatMap((id) => visibleRow(db, ownerId, 'image', id)?.data ?? []);

const toRequest = ({ db, jobs }: Services, ownerId: Id, row: RequestRow): PictureRequest => {
  const job = isOpen(row) ? jobs.list(ownerId).find((item) => item.id === row.job_id) : undefined;
  return {
    id: row.id,
    bookId: row.book_id,
    kind: row.kind,
    target: targetOf(row),
    state: row.state,
    error: row.error,
    resumesAt: job?.resumesAt ?? null,
    jobId: row.job_id,
    candidates: visibleCandidates(db, ownerId, row.id).map(toCandidate),
    references: referencesOf(db, ownerId, row.id),
    insteadOf: row.instead_of,
    createdAt: row.created_at,
  };
};

/** Throws not_found also when the target is hidden from the reader now. */
export const getRequest = (services: Services, ownerId: Id, requestId: Id): PictureRequest => {
  const row = findRequest(services.db, ownerId, requestId);
  subjectOf(services.db, ownerId, targetOf(row));
  return toRequest(services, ownerId, row);
};

const newest = (db: Db, ownerId: Id, target: PictureTarget, kind: Kind): RequestRow | undefined =>
  db
    .prepare<[Id, string, Kind], RequestRow>(
      `SELECT * FROM picture_requests WHERE owner_id = ? AND target_key = ? AND kind = ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(ownerId, targetKey(target), kind);

export const latestRequest = (
  services: Services,
  ownerId: Id,
  { target, kind }: { target: PictureTarget; kind: Kind },
): PictureRequest | null => {
  subjectOf(services.db, ownerId, target);
  const row = newest(services.db, ownerId, target, kind);
  return row ? toRequest(services, ownerId, row) : null;
};

const isOpen = (row: RequestRow): boolean => row.state === 'queued' || row.state === 'running';

type Instead = PictureComplaint & { imageId: Id };

const wordsOf = ({ faults, note }: PictureComplaint): string => JSON.stringify({ faults, note });

const create = (
  services: Services,
  ownerId: Id,
  {
    target,
    bookId,
    kind,
    anotherAngleOf = null,
    instead,
  }: Pick<PictureRequest, 'target' | 'bookId' | 'kind'> & {
    anotherAngleOf?: Id | null;
    instead?: Instead | undefined;
  },
): PictureRequest => {
  const { db, jobs, events } = services;
  const id = newId();
  const key = targetKey(target);
  let rev: number | null = null;
  transact(db, () => {
    db.prepare(
      `INSERT INTO picture_requests
         (id, owner_id, book_id, kind, target, target_key, another_angle_of, instead_of, complaint, state,
          created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
    ).run(
      id,
      ownerId,
      bookId,
      kind,
      JSON.stringify(target),
      key,
      anotherAngleOf,
      instead?.imageId ?? null,
      instead ? wordsOf(instead) : null,
      now(),
    );
    if (instead) {
      saveRating(db, ownerId, { ...instead, target, liked: false, requestId: id });
      rev = touchInsteadOf(db, ownerId, id);
    }
    const jobKind = kind === 'search' ? 'picture_search' : 'picture_generate';
    // One key per target, so that a new request takes the place of one that failed.
    const job = jobs.enqueue(ownerId, {
      kind: jobKind,
      bookId,
      targetId: id,
      dedupeKey: `${jobKind}:${key}`,
    });
    db.prepare('UPDATE picture_requests SET job_id = ? WHERE id = ?').run(job.id, id);
  });
  events.publish(ownerId, { type: 'status' });
  if (rev !== null) events.publish(ownerId, { type: 'sync', rev });
  jobs.wake();
  return getRequest(services, ownerId, id);
};

export const startSearch = (
  services: Services,
  ownerId: Id,
  { target, fresh }: { target: PictureTarget; fresh: boolean },
): PictureRequest => {
  const { db, config } = services;
  const { bookId } = subjectOf(db, ownerId, target);
  const last = newest(db, ownerId, target, 'search');
  if (last && (isOpen(last) || (last.state === 'done' && !fresh))) return toRequest(services, ownerId, last);
  if (!config.pictures.searxngUrl) throw new ApiError('search_blocked');
  return create(services, ownerId, { target, bookId, kind: 'search' });
};

/** A finished search is only searched again when the reader wants new results, so stored ones do not count. */
export const isRepeated = (db: Db, ownerId: Id, requestId: Id): boolean => {
  const row = findRequest(db, ownerId, requestId);
  return (
    db
      .prepare(
        `SELECT 1 FROM picture_requests
         WHERE owner_id = ? AND target_key = ? AND kind = 'search' AND state = 'done' AND id < ?`,
      )
      .get(ownerId, row.target_key, requestId) !== undefined
  );
};

export const startGeneration = (
  services: Services,
  ownerId: Id,
  {
    target,
    anotherAngleOf,
    instead,
  }: { target: PictureTarget; anotherAngleOf: Id | null; instead?: Instead | undefined },
): PictureRequest => {
  const { db } = services;
  const { bookId } = subjectOf(db, ownerId, target);
  if (instead) {
    if (target.type === 'book') throw new ApiError('bad_request');
    if (!visibleRow(db, ownerId, 'image', instead.imageId)) throw new ApiError('not_found');
  }
  if (anotherAngleOf) {
    const earlier = findRequest(db, ownerId, anotherAngleOf);
    if (earlier.kind !== 'generate' || earlier.target_key !== targetKey(target)) {
      throw new ApiError('not_found');
    }
  }
  const last = newest(db, ownerId, target, 'generate');
  if (last && isOpen(last)) {
    // The words still reach a drawing that has not begun, and are kept in any case.
    if (instead) {
      const rev = transact(db, () => {
        saveRating(db, ownerId, { ...instead, target, liked: false, requestId: last.id });
        db.prepare(
          "UPDATE picture_requests SET instead_of = ?, complaint = ? WHERE id = ? AND state = 'queued'",
        ).run(instead.imageId, wordsOf(instead), last.id);
        return touchInsteadOf(db, ownerId, last.id);
      });
      if (rev !== null) services.events.publish(ownerId, { type: 'sync', rev });
    }
    return toRequest(services, ownerId, last);
  }
  if (!painterOf(services)) throw new ApiError('generation_unavailable');
  const quota = pictureQuota(services, ownerId);
  if (quota.refusedUntil || quota.used >= quota.limit) {
    const resetsAt = quota.painter ? quota.resetsAt : nextRequestAt(services, ownerId, quota.limit);
    throw new ApiError('picture_quota', undefined, { resetsAt });
  }
  return create(services, ownerId, { target, bookId, kind: 'generate', anotherAngleOf, instead });
};

/** The candidate and its request, when the reader may see both. */
const findCandidate = (db: Db, ownerId: Id, candidateId: Id) => {
  const row = db
    .prepare<{ ownerId: Id; id: Id }, CandidateRow>(
      `SELECT c.* FROM picture_candidates c WHERE c.id = :id AND c.owner_id = :ownerId AND ${VISIBLE}`,
    )
    .get({ ownerId, id: candidateId });
  if (!row) throw new ApiError('not_found');
  const request = findRequest(db, ownerId, row.request_id);
  subjectOf(db, ownerId, targetOf(request));
  return { row, request };
};

export const revealCandidate = (services: Services, ownerId: Id, candidateId: Id): PictureCandidate => {
  const { db, events } = services;
  const { row, request } = findCandidate(db, ownerId, candidateId);
  const at = row.user_revealed_at ?? now();
  db.prepare('UPDATE picture_candidates SET user_revealed_at = ? WHERE id = ?').run(at, row.id);
  events.publish(ownerId, { type: 'picture_request', id: request.id });
  return toCandidate({ ...row, user_revealed_at: at });
};

/** The stored picture of a candidate. Made once, with the same files. */
export const storeCandidate = async (services: Services, ownerId: Id, candidateId: Id): Promise<Id> => {
  const { db, files, events } = services;
  const { row, request } = findCandidate(db, ownerId, candidateId);
  const isStored = (id: Id | null): id is Id =>
    id !== null &&
    db.prepare('SELECT 1 FROM images WHERE id = ? AND deleted_at IS NULL').get(id) !== undefined;
  if (isStored(row.image_id)) return row.image_id;

  const sha256 = db
    .prepare<[Id], string>('SELECT sha256 FROM files WHERE id = ?')
    .pluck()
    .get(row.screen_file_id) as string;
  const { palette } = await preparePicture(await readFile(files.path(sha256)));
  const { id, rev } = transact(db, () => {
    const rev = nextRev(db, ownerId);
    const current = db
      .prepare<[Id], CandidateRow>('SELECT * FROM picture_candidates WHERE id = ?')
      .get(row.id);
    // Chosen twice at the same time, or replaced by a new run of the job.
    if (!current) throw new ApiError('conflict');
    if (isStored(current.image_id)) return { id: current.image_id, rev };
    const columns = Object.fromEntries(
      PICTURE_COLUMNS.map((name) => [name, current[name]]),
    ) as unknown as PictureColumns;
    const image: ImageRow = {
      ...columns,
      bookId: request.book_id,
      alwaysVisible: false,
      revealedAt: current.user_revealed_at,
      chapterId: null,
      palette: JSON.stringify(palette),
      deps: JSON.parse(current.chapter_ids) as Id[],
    };
    const id = insertImage(db, ownerId, image, rev);
    if (current.origin === 'ai') {
      db.prepare(
        `INSERT INTO image_references (image_id, reference_image_id)
         SELECT ?, image_id FROM picture_references WHERE request_id = ?`,
      ).run(id, request.id);
    }
    db.prepare('UPDATE picture_candidates SET image_id = ? WHERE id = ?').run(id, current.id);
    return { id, rev };
  });
  events.publish(ownerId, { type: 'sync', rev });
  return id;
};

/** Makes the picture the main one of its target, or only adds it. A recap block has just one picture. */
const useFor = (
  services: Services,
  ownerId: Id,
  target: PictureTarget,
  imageId: Id,
  as: 'hero' | 'gallery',
): Image => {
  const { db, events } = services;
  if (target.type === 'card') {
    const rev = transact(db, () => {
      const rev = nextRev(db, ownerId);
      addToCard(db, ownerId, { cardId: target.cardId, imageId, role: 'gallery' }, rev);
      return rev;
    });
    events.publish(ownerId, { type: 'sync', rev });
  }
  const change =
    target.type === 'recap_block'
      ? {
          type: 'recap.set_picture',
          payload: { recapId: target.recapId, blockId: target.blockId, imageId },
        }
      : as === 'gallery'
        ? null
        : target.type === 'card'
          ? { type: 'card.set_hero', payload: { cardId: target.cardId, imageId } }
          : { type: 'book.set_hero', payload: { bookId: target.bookId, imageId } };
  if (change) {
    const [result] = applyOps(services, ownerId, [{ opId: newId(), at: now(), ...change }]).results;
    if (result?.status !== 'applied') throw new ApiError(result?.error ?? 'internal');
  }
  const image = visibleRow(db, ownerId, 'image', imageId)?.data;
  if (!image) throw new ApiError('not_found');
  return image;
};

/** A disliked picture leaves the gallery of its card once there is another one in its place. */
const letGo = (
  { db, events }: Services,
  ownerId: Id,
  request: RequestRow,
  { imageId, chosenId }: { imageId: Id; chosenId: Id },
): void => {
  const target = targetOf(request);
  const rev = transact(db, () => {
    const next = nextRev(db, ownerId);
    if (target.type === 'card') {
      const { cardId } = target;
      db.prepare('DELETE FROM card_images WHERE card_id = ? AND image_id = ?').run(cardId, imageId);
      // Not NULL: a card without a picture of its own does not fall back to an early one.
      db.prepare(
        `UPDATE cards SET rev = :next, hero_image_id = CASE hero_image_id WHEN :imageId THEN :chosenId ELSE hero_image_id END
         WHERE id = :cardId`,
      ).run({ next, imageId, chosenId, cardId });
    }
    return touchInsteadOf(db, ownerId, request.id) ?? next;
  });
  events.publish(ownerId, { type: 'sync', rev });
};

export const chooseCandidate = async (
  services: Services,
  ownerId: Id,
  candidateId: Id,
  as: 'hero' | 'gallery',
): Promise<Image> => {
  const { row, request } = findCandidate(services.db, ownerId, candidateId);
  if (isBlurOnly(row)) throw new ApiError('content_hidden');
  const imageId = await storeCandidate(services, ownerId, candidateId);
  const image = useFor(services, ownerId, targetOf(request), imageId, as);
  if (request.instead_of && as === 'hero') {
    letGo(services, ownerId, request, { imageId: request.instead_of, chosenId: imageId });
  }
  services.events.publish(ownerId, { type: 'picture_request', id: request.id });
  return image;
};

/** Downloads a picture the reader named. Refuses private addresses and anything that is not an image. */
export const pasteLink = async (
  services: Services,
  ownerId: Id,
  { target, url, artist }: { target: PictureTarget; url: string; artist: string | null },
): Promise<Image> => {
  const { bookId } = subjectOf(services.db, ownerId, target);
  const imageId = await storeImage(services, ownerId, {
    bookId,
    origin: 'link',
    data: await download(url),
    alwaysVisible: true,
    doubtful: false,
    chapterId: null,
    deps: [],
    description: null,
    artist: artist || null,
    sourceName: new URL(url).hostname.replace(/^www\./, ''),
    sourceUrl: url,
  });
  return useFor(services, ownerId, target, imageId, 'hero');
};

export interface NewCandidate
  extends Pick<PictureColumns, 'origin' | 'description' | 'artist' | 'source_name' | 'source_url'> {
  picture: Prepared;
  doubtful: boolean;
  closeToReference: boolean;
  chapterIds: Id[];
  drawnBy?: string;
}

/** Stores what a job found and closes its request in one transaction. A second run replaces the first. */
export const finishRequest = async (
  services: Services,
  ownerId: Id,
  requestId: Id,
  candidates: NewCandidate[],
): Promise<void> => {
  const { db, events } = services;
  const rows: { columns: PictureColumns; chapterIds: Id[] }[] = [];
  for (const candidate of candidates) {
    const { picture, doubtful, closeToReference, chapterIds, drawnBy, ...rest } = candidate;
    const stored = await storeFiles(services, ownerId, picture);
    rows.push({
      columns: {
        ...rest,
        ...stored,
        doubtful: doubtful ? 1 : 0,
        close_to_reference: closeToReference ? 1 : 0,
        drawn_by: drawnBy ?? null,
      },
      chapterIds,
    });
  }
  const rev = transact(db, () => {
    db.prepare('DELETE FROM picture_candidates WHERE request_id = ?').run(requestId);
    const insert = db.prepare(
      `INSERT INTO picture_candidates (id, owner_id, request_id, ord, chapter_ids, created_at, ${columnList})
       VALUES (:id, :ownerId, :requestId, :ord, :chapterIds, :at, ${valueList})`,
    );
    rows.forEach(({ columns, chapterIds }, ord) => {
      insert.run({
        ...columns,
        id: newId(),
        ownerId,
        requestId,
        ord,
        chapterIds: JSON.stringify(chapterIds),
        at: now(),
      });
    });
    db.prepare("UPDATE picture_requests SET state = 'done', error = NULL WHERE id = ?").run(requestId);
    return touchInsteadOf(db, ownerId, requestId);
  });
  events.publish(ownerId, { type: 'picture_request', id: requestId });
  if (rev !== null) events.publish(ownerId, { type: 'sync', rev });
};

/** Marks a request as running. Null when it is gone or finished already. */
export const beginRequest = (
  { db, events }: Services,
  ownerId: Id,
  requestId: Id | null,
): { id: Id; target: PictureTarget; anotherAngleOf: Id | null; insteadOf: Id | null } | null => {
  if (!requestId) return null;
  const row = db
    .prepare<[Id, Id], { target: string; another_angle_of: Id | null; instead_of: Id | null }>(
      `UPDATE picture_requests SET state = 'running', error = NULL
       WHERE id = ? AND owner_id = ? AND state <> 'done' RETURNING target, another_angle_of, instead_of`,
    )
    .get(requestId, ownerId);
  if (!row) return null;
  events.publish(ownerId, { type: 'picture_request', id: requestId });
  return {
    id: requestId,
    target: targetOf(row),
    anotherAngleOf: row.another_angle_of,
    insteadOf: row.instead_of,
  };
};
