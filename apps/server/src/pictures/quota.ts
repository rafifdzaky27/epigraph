import type { Id, PictureQuota } from '@epigraph/shared';
import { type Db, transact } from '../db/index';
import type { Services } from '../services';

/** Requests of this process that are in `picture_usage` already, although their job still runs. */
const counted = new Set<Id>();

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
  return {
    used: usedToday(db, ownerId) + waiting.length,
    limit: config.pictures.requestsPerDay,
    resetsAt: reset.toISOString(),
  };
};

/** Call it right before the first picture is asked for. Answers false when the quota of today is used up. */
export const countRequest = ({ config, db }: Services, ownerId: Id, requestId: Id): boolean =>
  transact(db, () => {
    if (usedToday(db, ownerId) >= config.pictures.requestsPerDay) return false;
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

/** The image service itself said that the free quota is used up, so nothing is left whatever we counted. */
export const useUpQuota = ({ config, db }: Services, ownerId: Id): void => {
  db.prepare(
    `INSERT INTO picture_usage (owner_id, day, requests) VALUES (:ownerId, :day, :limit)
     ON CONFLICT DO UPDATE SET requests = max(requests, :limit)`,
  ).run({ ownerId, day: today(), limit: config.pictures.requestsPerDay });
};
