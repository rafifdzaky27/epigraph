import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { api, type Id, type KosyncStatus, newId, now } from '@epigraph/shared';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ACCESS_HEADER, accessVerifier } from '../auth/access';
import { nextRev, transact } from '../db/index';
import { type App, type AppEnv, route } from '../http/route';
import type { Services } from '../services';
import { createFailureLimit } from './limit';
import { chapterAtPosition } from './position';

export { chapterAtPosition };

const MAX_BODY_BYTES = 64 * 1024;

const Document = z.string().regex(/^[\w-]{1,64}$/);

const Progress = z.object({
  document: Document,
  progress: z.string().min(1).max(2000),
  percentage: z.number().transform((value) => Math.min(1, Math.max(0, value))),
  device: z.string().max(200).optional(),
  device_id: z.string().max(200).optional(),
});

const UNAUTHORIZED = { code: 2001, message: 'Unauthorized' };
const INVALID = { code: 2003, message: 'Invalid request' };

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** The owner of the key in the request headers, or null. */
const keyOwner = ({ db }: Services, username: string, key: string): Id | null => {
  const user = db
    .prepare<[string], { id: Id; kosync_key_hash: string }>(
      'SELECT id, kosync_key_hash FROM users WHERE kosync_username = ?',
    )
    .get(username);
  // An unknown name is compared too, so that it takes as long as a wrong key.
  const stored = user ? Buffer.from(user.kosync_key_hash, 'hex') : Buffer.alloc(32);
  return timingSafeEqual(sha256(key), stored) && user ? user.id : null;
};

const bookOfDocument = ({ db }: Services, ownerId: Id, document: string): Id | null =>
  db
    .prepare<[Id, string], Id>(
      `SELECT id FROM books WHERE owner_id = ? AND kosync_document = ? AND state = 'active'
         AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    )
    .pluck()
    .get(ownerId, document) ?? null;

/** Stores the latest position of a document. It only makes a suggestion and never ticks a chapter. */
const storePosition = (services: Services, ownerId: Id, input: z.output<typeof Progress>): string => {
  const { db, events } = services;
  const at = now();
  const rev = transact(db, () => {
    const bookId = bookOfDocument(services, ownerId, input.document);
    const chapterId = bookId === null ? null : chapterAtPosition(services, bookId, input);
    const next = nextRev(db, ownerId);
    // A dismissed suggestion stays dismissed while the reading app repeats the same position.
    db.prepare(
      `INSERT INTO kosync_progress
         (id, owner_id, document, book_id, chapter_id, progress, percentage, device, device_id, at, rev)
       VALUES (@id, @ownerId, @document, @bookId, @chapterId, @progress, @percentage, @device, @deviceId, @at, @rev)
       ON CONFLICT (owner_id, document) DO UPDATE SET
         dismissed = CASE WHEN progress = excluded.progress THEN dismissed ELSE 0 END,
         book_id = excluded.book_id, chapter_id = excluded.chapter_id, progress = excluded.progress,
         percentage = excluded.percentage, device = excluded.device, device_id = excluded.device_id,
         at = excluded.at, rev = excluded.rev`,
    ).run({
      id: newId(),
      ownerId,
      document: input.document,
      bookId,
      chapterId,
      progress: input.progress,
      percentage: input.percentage,
      device: input.device ?? null,
      deviceId: input.device_id ?? null,
      at,
      rev: next,
    });
    if (input.device)
      db.prepare('UPDATE users SET kosync_device = ? WHERE id = ?').run(input.device, ownerId);
    return next;
  });
  events.publish(ownerId, { type: 'sync', rev });
  events.publish(ownerId, { type: 'status' });
  return at;
};

/**
 * Attaches positions that arrived before their book was in the library. Call it after a book becomes active.
 */
export const linkPositions = (services: Services, ownerId: Id, bookId: Id): void => {
  const { db, events } = services;
  const rev = transact(db, () => {
    const waiting = db
      .prepare<[{ ownerId: Id; bookId: Id }], { id: Id; progress: string; percentage: number }>(
        `SELECT p.id, p.progress, p.percentage FROM kosync_progress p
         JOIN books b ON b.id = :bookId AND b.owner_id = p.owner_id AND b.kosync_document = p.document
         WHERE p.owner_id = :ownerId AND b.state = 'active' AND b.deleted_at IS NULL
           AND p.book_id IS NOT b.id`,
      )
      .all({ ownerId, bookId });
    if (waiting.length === 0) return null;
    const next = nextRev(db, ownerId);
    for (const row of waiting) {
      db.prepare('UPDATE kosync_progress SET book_id = ?, chapter_id = ?, rev = ? WHERE id = ?').run(
        bookId,
        chapterAtPosition(services, bookId, row),
        next,
        row.id,
      );
    }
    return next;
  });
  if (rev !== null) events.publish(ownerId, { type: 'sync', rev });
};

interface Stored {
  document: string;
  progress: string;
  percentage: number;
  device: string | null;
  device_id: string | null;
  at: string;
}

const seconds = (at: string) => Math.floor(Date.parse(at) / 1000);

/**
 * The KOReader sync protocol below `/kosync`, with its own login in the headers `X-Auth-User` and `X-Auth-Key`
 * (the client sends the MD5 of the password as key):
 * `GET /users/auth`, `POST /users/create` (always refused, keys are made in Settings),
 * `PUT /syncs/progress`, `GET /syncs/progress/:document`, `GET /healthcheck`.
 * With `ACCESS_SYNC_AUDIENCE` set, the token of the sync Access application is needed as well.
 */
export const kosyncRoutes = (app: App, services: Services): void => {
  const { auth } = services.config;
  const verify =
    auth.mode === 'access' && auth.syncAudience ? accessVerifier(auth.teamDomain, auth.syncAudience) : null;
  const limit = createFailureLimit();

  /** The owner of the request, or the answer that refuses it. */
  const login = (c: Context<AppEnv>): Id | Response => {
    const client = c.req.header('cf-connecting-ip') ?? 'direct';
    if (limit.blocked(client)) return c.json({ code: 2001, message: 'Too many attempts' }, 429);
    const username = c.req.header('x-auth-user');
    const key = c.req.header('x-auth-key');
    if (!username || !key) return c.json(UNAUTHORIZED, 401);
    const ownerId = keyOwner(services, username, key);
    if (!ownerId) {
      limit.fail(client);
      return c.json(UNAUTHORIZED, 401);
    }
    services.db.prepare('UPDATE users SET kosync_seen_at = ? WHERE id = ?').run(now(), ownerId);
    return ownerId;
  };

  app.use('/kosync/*', async (c, next) => {
    c.header('cache-control', 'no-store');
    if (verify && !(await verify(c.req.header(ACCESS_HEADER)))) return c.json(UNAUTHORIZED, 403);
    await next();
  });
  app.use('/kosync/*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json(INVALID, 413) }));

  app.get('/kosync/healthcheck', (c) => c.json({ state: 'OK' }));
  // Readest tries to register after a failed login. 402 makes it say that the login is wrong.
  app.post('/kosync/users/create', (c) =>
    c.json({ code: 2002, message: 'Username is already registered.' }, 402),
  );
  app.get('/kosync/users/auth', (c) => {
    const owner = login(c);
    return owner instanceof Response ? owner : c.json({ authorized: 'OK' });
  });
  app.put('/kosync/syncs/progress', async (c) => {
    const owner = login(c);
    if (owner instanceof Response) return owner;
    const body = Progress.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(INVALID, 403);
    const at = storePosition(services, owner, body.data);
    return c.json({ document: body.data.document, timestamp: seconds(at) });
  });
  app.get('/kosync/syncs/progress/:document', (c) => {
    const owner = login(c);
    if (owner instanceof Response) return owner;
    const row = services.db
      .prepare<[Id, string], Stored>(
        `SELECT document, progress, percentage, device, device_id, at FROM kosync_progress
         WHERE owner_id = ? AND document = ?`,
      )
      .get(owner, c.req.param('document'));
    if (!row) return c.json({});
    const { at, device, device_id, ...position } = row;
    return c.json({ ...position, device: device ?? '', device_id: device_id ?? '', timestamp: seconds(at) });
  });
};

export const kosyncStatus = ({ db }: Services, ownerId: Id): KosyncStatus => {
  const user = db
    .prepare<[Id], { username: string | null; seen: string | null; device: string | null }>(
      `SELECT kosync_username AS username, kosync_seen_at AS seen, kosync_device AS device
       FROM users WHERE id = ?`,
    )
    .get(ownerId);
  const unmatched = db
    .prepare<[Id], number>(
      `SELECT count(*) FROM kosync_progress p WHERE p.owner_id = ? AND NOT EXISTS (
         SELECT 1 FROM books b WHERE b.owner_id = p.owner_id AND b.kosync_document = p.document
           AND b.state = 'active' AND b.deleted_at IS NULL)`,
    )
    .pluck()
    .get(ownerId);
  return {
    configured: Boolean(user?.username),
    username: user?.username ?? null,
    lastSeenAt: user?.seen ?? null,
    lastDevice: user?.device ?? null,
    unmatchedDocuments: unmatched ?? 0,
  };
};

/** Makes a new password and stores only its hash. The old one stops working. */
export const createKosyncKey = (
  services: Services,
  ownerId: Id,
): { serverUrl: string; username: string; password: string } => {
  const { db, config, events } = services;
  const password = randomBytes(32).toString('base64url');
  const md5 = createHash('md5').update(password).digest('hex');
  const username = db
    .prepare<[string, string, Id], string>(
      `UPDATE users SET kosync_username = coalesce(kosync_username, ?), kosync_key_hash = ? WHERE id = ?
       RETURNING kosync_username`,
    )
    .pluck()
    .get(`reader-${randomBytes(4).toString('hex')}`, sha256(md5).toString('hex'), ownerId) as string;
  events.publish(ownerId, { type: 'status' });
  return { serverUrl: `${config.publicUrl.replace(/\/+$/, '')}/kosync`, username, password };
};

/** The Settings side of kosync, behind the normal login. */
export const kosyncKeyRoutes = (app: App, services: Services): void => {
  route(app, api.createKosyncKey, ({ ownerId }) => createKosyncKey(services, ownerId));
};
