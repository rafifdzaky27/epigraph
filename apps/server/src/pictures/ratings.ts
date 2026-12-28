import { type Id, now, type PictureComplaint, type PictureFault, type PictureTarget } from '@epigraph/shared';
import { AI_LOGIC } from '../ai-modes';
import { type Db, nextRev } from '../db/index';

interface NewRating extends PictureComplaint {
  imageId: Id;
  target: PictureTarget;
  liked: boolean;
  requestId?: Id;
  at?: string;
}

export const saveRating = (db: Db, ownerId: Id, rating: NewRating): void => {
  db.prepare(
    `INSERT INTO picture_ratings (image_id, owner_id, target, liked, faults, note, request_id, ai_logic, rated_at)
     VALUES (:imageId, :ownerId, :target, :liked, :faults, :note, :requestId, :logic, :at)
     ON CONFLICT DO UPDATE SET target = excluded.target, liked = excluded.liked, faults = excluded.faults,
       note = excluded.note, request_id = coalesce(excluded.request_id, request_id), ai_logic = excluded.ai_logic,
       rated_at = excluded.rated_at`,
  ).run({
    imageId: rating.imageId,
    ownerId,
    target: JSON.stringify(rating.target),
    liked: rating.liked ? 1 : 0,
    faults: JSON.stringify(rating.faults),
    note: rating.note,
    requestId: rating.requestId ?? null,
    logic: AI_LOGIC,
    at: rating.at ?? now(),
  });
};

export const isLiked = (db: Db, imageId: Id): boolean =>
  db.prepare('SELECT 1 FROM picture_ratings WHERE image_id = ? AND liked = 1').get(imageId) !== undefined;

/** The reader said that somebody looks wrong in it, or gave no reason. Then no new scene may copy that face. */
export const hasWrongFace = (db: Db, imageId: Id): boolean => {
  const faults = db
    .prepare<[Id], string>('SELECT faults FROM picture_ratings WHERE image_id = ? AND liked = 0')
    .pluck()
    .get(imageId);
  if (faults === undefined) return false;
  const named = JSON.parse(faults) as PictureFault[];
  return named.length === 0 || named.includes('person');
};

/** Devices show how far a request is beside the disliked picture, so that picture gets a new rev with each step. */
export const touchInsteadOf = (db: Db, ownerId: Id, requestId: Id): number | null => {
  const isWaiting = db.prepare('SELECT 1 FROM picture_ratings WHERE request_id = ?').get(requestId);
  if (!isWaiting) return null;
  const rev = nextRev(db, ownerId);
  db.prepare(
    'UPDATE images SET rev = ? WHERE id IN (SELECT image_id FROM picture_ratings WHERE request_id = ?)',
  ).run(rev, requestId);
  return rev;
};

const SAYS: Record<PictureFault, string> = {
  person: 'The face, the body, the hair or the age of somebody is wrong.',
  clothes: 'The clothes or what somebody carries are wrong.',
  place: 'The place around them is wrong.',
  moment: 'It shows another moment than the one that is meant.',
  style: 'The style of the painting does not fit.',
};

/** The words of the reader for the AI. */
export const complaintText = ({ faults, note }: PictureComplaint): string =>
  [...faults.map((fault) => SAYS[fault]), ...(note ? [`In the words of the reader: ${note}`] : [])].join(
    ' ',
  ) || 'The reader does not like it and does not say why.';

/** The complaint that a request has to answer. Null for an ordinary request. */
export const complaintOf = (db: Db, requestId: Id): string | null => {
  const row = db
    .prepare<[Id], { faults: string; note: string | null }>(
      `SELECT t.faults, t.note FROM picture_requests q JOIN picture_ratings t ON t.image_id = q.instead_of
       WHERE q.id = ? AND t.liked = 0`,
    )
    .get(requestId);
  return row ? complaintText({ faults: JSON.parse(row.faults) as PictureFault[], note: row.note }) : null;
};
