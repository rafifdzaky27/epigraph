import {
  ApiError,
  api,
  type ErrorCode,
  type Id,
  now,
  Op,
  type OpResult,
  type OpsResponse,
} from '@epigraph/shared';
import Database from 'better-sqlite3';
import { currentRev, type Db, nextRev, transact } from '../db/index';
import { touchChapterDependents } from '../db/visible';
import { describeError } from '../describe-error';
import { type App, route } from '../http/route';
import { planNextChapter } from '../pipeline/ahead';
import type { Services } from '../services';
import { applyOp } from './apply';

export { tickChapters, untickChapters } from './reads';

const result = (opId: string, error: ErrorCode | null): OpResult => ({
  opId,
  status: error === null ? 'applied' : 'rejected',
  error,
});

/** Operations are remembered per owner, so the ids of two owners can never meet. */
const storedId = (ownerId: Id, opId: Id): string => `${ownerId}/${opId}`;

const remember = (db: Db, ownerId: Id, op: Op, error: ErrorCode | null): void => {
  db.prepare(
    `INSERT INTO ops (op_id, owner_id, type, payload, status, error, at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    storedId(ownerId, op.opId),
    ownerId,
    op.type,
    JSON.stringify(op.payload),
    result(op.opId, error).status,
    error,
    op.at,
    now(),
  );
};

/** The whole database does not work, for example because the disk is full. The operation is not the reason. */
const DATABASE_FAULT = /^SQLITE_(BUSY|LOCKED|FULL|IOERR|READONLY|CANTOPEN|CORRUPT|NOTADB|NOMEM|PROTOCOL)/;

/** What to tell the device, or null when it should send the operation again later. */
const rejection = (error: unknown): ErrorCode | null => {
  if (error instanceof ApiError) return error.code;
  if (error instanceof Database.SqliteError) {
    if (error.code.startsWith('SQLITE_CONSTRAINT')) return 'conflict';
    if (DATABASE_FAULT.test(error.code)) return null;
  }
  return 'internal';
};

/** An operation that arrives again changes nothing, but its device may not have the present state. */
const resend = (db: Db, ownerId: Id, op: Op): void => {
  if (op.type !== 'read.untick') return;
  // It hid the chapters at once, and did not hear yet that they were ticked again on another device.
  const ticked = db
    .prepare<[Id, string], Id>(
      'SELECT chapter_id FROM reads WHERE owner_id = ? AND chapter_id IN (SELECT value FROM json_each(?))',
    )
    .pluck()
    .all(ownerId, JSON.stringify(op.payload.chapterIds));
  if (ticked.length === 0) return;
  transact(db, () => touchChapterDependents(db, ownerId, ticked, nextRev(db, ownerId)));
};

/**
 * Applies operations in order, each in its own transaction and only once per `opId`. An operation that is
 * not valid or not allowed, or that the server fails on, is `rejected` and the next one still runs. Afterwards
 * it wakes the job queue and publishes one `sync` event.
 */
export const applyOps = (services: Services, ownerId: Id, ops: unknown[]): OpsResponse => {
  const { db, events, jobs } = services;
  const before = currentRev(db, ownerId);
  const findKnown = db.prepare<[string], { error: ErrorCode | null }>(
    'SELECT error FROM ops WHERE op_id = ?',
  );

  const run = (input: unknown): OpResult => {
    const parsed = Op.safeParse(input);
    if (!parsed.success) {
      const opId = (input as { opId?: unknown } | null)?.opId;
      return result(typeof opId === 'string' ? opId : '', 'bad_request');
    }
    const op = parsed.data;
    const known = findKnown.get(storedId(ownerId, op.opId));
    if (known) {
      if (known.error === null) resend(db, ownerId, op);
      return result(op.opId, known.error);
    }
    try {
      transact(db, () => {
        applyOp(services, ownerId, op);
        remember(db, ownerId, op, null);
      });
      return result(op.opId, null);
    } catch (error) {
      const code = rejection(error);
      if (code === null) throw error;
      if (code === 'internal') console.error(`Operation ${op.type} failed: ${describeError(error)}`);
      remember(db, ownerId, op, code);
      return result(op.opId, code);
    }
  };

  try {
    const results = ops.map(run);
    if (currentRev(db, ownerId) !== before) planNextChapter(services, ownerId);
    return { results, rev: currentRev(db, ownerId) };
  } finally {
    // Also after a fault, because the operations before it are applied.
    const rev = currentRev(db, ownerId);
    if (rev !== before) {
      jobs.wake();
      events.publish(ownerId, { type: 'sync', rev });
    }
  }
};

export const opsRoutes = (app: App, services: Services): void => {
  route(app, api.ops, ({ ownerId, body }) => applyOps(services, ownerId, body.ops));
};
