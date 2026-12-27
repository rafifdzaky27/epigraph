import type { Id, PictureQuota, Timestamp } from '@epigraph/shared';
import { type Db, transact } from '../db/index';
import { drawingEngineOf, type Services } from '../services';
import { accountHeldUntil, drawsUntil, painterOf, SHARE_FOR_READER } from './painter';

/** Requests of this process that are in `picture_uses` already, although their job still runs. */
const counted = new Set<Id>();

/**
 * Cloudflare says that the free quota resets at midnight UTC, but it goes on refusing until about 24 hours after
 * the use: https://github.com/cloudflare/cloudflare-docs/issues/34137
 */
const WINDOW_MS = 24 * 60 * 60_000;
const TRY_AGAIN_MS = 60 * 60_000;

const iso = (time: number): Timestamp => new Date(time).toISOString();

/** Until when the image service is not asked, because it said that nothing is left. Null when it may be asked. */
export const refusedUntil = (db: Db): Timestamp | null =>
  db
    .prepare<[string], Timestamp>('SELECT until FROM picture_refusal WHERE until > ?')
    .pluck()
    .get(iso(Date.now())) ?? null;

/** When requests of the last 24 hours were sent, the newest first. */
const recentUses = (db: Db, ownerId: Id): Timestamp[] =>
  db
    .prepare<[Id, string], Timestamp>(
      'SELECT at FROM picture_uses WHERE owner_id = ? AND at > ? ORDER BY at DESC',
    )
    .pluck()
    .all(ownerId, iso(Date.now() - WINDOW_MS));

/**
 * Counts what was sent to the image service in 24 hours, and the requests that still wait for it. A service with
 * an account of its own counts for itself.
 */
export const pictureQuota = (services: Services, ownerId: Id): PictureQuota => {
  const { config, db } = services;
  const painter = painterOf(services);
  const account = painter?.account();
  const checkedBy = drawingEngineOf(services).title;
  if (painter && account) {
    const limit = Math.max(1, config.pictures.requestsPerDay);
    const heldUntil = accountHeldUntil(account, SHARE_FOR_READER);
    return {
      used: heldUntil ? limit : 0,
      limit,
      resetsAt: heldUntil ?? iso(Date.now()),
      painter: { ...account, name: painter.title, drawsUntil: drawsUntil(services) },
      checkedBy,
    };
  }
  const waiting = db
    .prepare<[Id], Id>(
      `SELECT id FROM picture_requests
       WHERE owner_id = ? AND kind = 'generate' AND state IN ('queued', 'running')`,
    )
    .pluck()
    .all(ownerId)
    .filter((id) => !counted.has(id));
  const uses = recentUses(db, ownerId);
  const last = uses[0] ? Date.parse(uses[0]) : Date.now();
  return {
    used: uses.length + waiting.length,
    limit: config.pictures.requestsPerDay,
    resetsAt: iso(last + WINDOW_MS),
    refusedUntil: refusedUntil(db),
    checkedBy,
  };
};

/** When a request may be sent that leaves the count at or below `limit`. */
export const nextRequestAt = ({ db }: Services, ownerId: Id, limit: number): Timestamp => {
  const inTheWay = recentUses(db, ownerId)[Math.max(0, limit - 1)];
  const refused = refusedUntil(db);
  if (!inTheWay) return refused ?? iso(Date.now() + TRY_AGAIN_MS);
  return iso(Math.max(Date.parse(inTheWay) + WINDOW_MS, Date.parse(refused ?? '') || 0));
};

/** Call it right before the first picture is asked for. Answers false when nothing is left. */
export const countRequest = ({ config, db }: Services, ownerId: Id, requestId: Id): boolean =>
  transact(db, () => {
    if (refusedUntil(db) || recentUses(db, ownerId).length >= config.pictures.requestsPerDay) return false;
    db.prepare('INSERT INTO picture_uses (owner_id, at) VALUES (?, ?)').run(ownerId, iso(Date.now()));
    counted.add(requestId);
    return true;
  });

/** Call it when the service refused a request that was just counted. It used nothing. */
export const uncountRequest = ({ db }: Services, ownerId: Id): void => {
  db.prepare('DELETE FROM picture_uses WHERE id = (SELECT max(id) FROM picture_uses WHERE owner_id = ?)').run(
    ownerId,
  );
};

/** Call it when the job ends. If the job runs again, it asks for new pictures and counts again. */
export const forgetRequest = (requestId: Id): void => {
  counted.delete(requestId);
};

/** The image service itself said that nothing is left. Nobody knows until when, so it is asked every hour. */
export const noteRefusal = ({ db }: Pick<Services, 'db'>): void => {
  db.prepare('INSERT OR REPLACE INTO picture_refusal (id, until) VALUES (1, ?)').run(
    iso(Date.now() + TRY_AGAIN_MS),
  );
};
