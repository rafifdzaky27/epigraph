import { GENERATED_PER_REQUEST, type Id, type PictureQuota } from '@epigraph/shared';
import { type Db, transact } from '../db/index';
import type { Services } from '../services';

/** Requests of this process that are in `picture_usage` already, although their job still runs. */
const counted = new Set<Id>();

const TRY_AGAIN_MS = 60 * 60_000;
/** Until when the image service is not asked, because it said that nothing is left. */
const refusedUntil = new WeakMap<Db, number>();

/** True for an hour after the image service said that nothing is left. */
export const isRefused = (db: Db): boolean => (refusedUntil.get(db) ?? 0) > Date.now();

/** The free quota of Cloudflare resets at midnight UTC. */
const today = (): string => new Date().toISOString().slice(0, 10);

const usedToday = (db: Db, ownerId: Id): number =>
  db
    .prepare<[Id, string], number>('SELECT requests FROM picture_usage WHERE owner_id = ? AND day = ?')
    .pluck()
    .get(ownerId, today()) ?? 0;

/** Counts what was sent to the image service today, and the requests that still wait for it. */
export const pictureQuota = ({ config, db }: Services, ownerId: Id): PictureQuota => {
  const waiting = db
    .prepare<[Id], Id>(
      `SELECT id FROM picture_requests
       WHERE owner_id = ? AND kind = 'generate' AND state IN ('queued', 'running')`,
    )
    .pluck()
    .all(ownerId)
    .filter((id) => !counted.has(id));
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  const limit = config.pictures.requestsPerDay;
  const used = usedToday(db, ownerId) + waiting.length;
  if (used < limit && isRefused(db)) {
    const again = Math.min(refusedUntil.get(db) ?? 0, reset.getTime());
    return { used: limit, limit, resetsAt: new Date(again).toISOString() };
  }
  return { used, limit, resetsAt: reset.toISOString() };
};

/** Call it right before the first picture is asked for. Answers false when the quota of today is used up. */
export const countRequest = ({ config, db }: Services, ownerId: Id, requestId: Id): boolean =>
  transact(db, () => {
    if (isRefused(db) || usedToday(db, ownerId) >= config.pictures.requestsPerDay) return false;
    db.prepare(
      `INSERT INTO picture_usage (owner_id, day, requests) VALUES (?, ?, 1)
       ON CONFLICT DO UPDATE SET requests = requests + 1`,
    ).run(ownerId, today());
    counted.add(requestId);
    return true;
  });

/** Call it when the job ends. If the job runs again, it asks for new pictures and counts again. */
export const forgetRequest = (requestId: Id): void => {
  counted.delete(requestId);
};

/**
 * The image service itself said that the free quota is used up. Right after midnight it can still say so for a
 * while, so this holds for an hour and not for the rest of the day.
 */
export const useUpQuota = ({ db }: Pick<Services, 'db'>): void => {
  refusedUntil.set(db, Date.now() + TRY_AGAIN_MS);
};

/** Earlier versions wrote the whole day off after one such answer. Call it once at the start. */
export const restoreQuota = ({ config, db }: Pick<Services, 'config' | 'db'>): void => {
  db.prepare(
    `UPDATE picture_usage SET requests = (
       SELECT CAST((count(*) + :size - 1) / :size AS INTEGER) FROM images i
       WHERE i.owner_id = picture_usage.owner_id AND i.origin = 'ai' AND i.created_at >= :day)
     WHERE day = :day AND requests >= :limit`,
  ).run({ day: today(), limit: config.pictures.requestsPerDay, size: GENERATED_PER_REQUEST });
};
