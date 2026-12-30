import {
  api,
  type Id,
  SHAPE_OF_TYPE,
  type SyncQuery,
  type SyncResponse,
  SyncRow,
  type SyncType,
} from '@epigraph/shared';
import { currentRev } from '../db/index';
import { changedRows, visibleIds } from '../db/visible';
import { type App, route } from '../http/route';
import type { Services } from '../services';
import { serverStatus } from '../settings/index';

/** One row that breaks a rule must not keep all others from the device. The log names it without its text. */
const isSendable = (row: SyncRow): boolean => {
  const { error } = SyncRow.safeParse(row);
  if (error) {
    const faults = error.issues.map(({ code, path }) => `${code} at ${path.join('.')}`);
    console.error(`Sync left out ${row.type} ${row.id}: ${faults.join(', ')}`);
  }
  return !error;
};

/** Reads `rev`, rows and ids in one read transaction, so that they belong together. */
export const pullChanges = (services: Services, ownerId: Id, query: SyncQuery): SyncResponse => {
  const { db } = services;
  const bookId = query.book ?? null;
  const isKnown = (type: string) => (SHAPE_OF_TYPE[type as SyncType] ?? 1) <= query.shape;
  return db.transaction((): SyncResponse => {
    const rev = currentRev(db, ownerId);
    const unchanged = query.since === rev;
    // A device is ahead of the server only after a backup was restored. It then needs everything again.
    const since = query.since > rev ? 0 : query.since;
    return {
      bookId,
      rev,
      upserts: unchanged
        ? []
        : changedRows(db, ownerId, { bookId, since }).filter((row) => isKnown(row.type) && isSendable(row)),
      visible: unchanged
        ? null
        : Object.fromEntries(
            Object.entries(visibleIds(db, ownerId, bookId)).filter(([type]) => isKnown(type)),
          ),
      status: serverStatus(services, ownerId),
    };
  })();
};

export const syncRoutes = (app: App, services: Services): void => {
  route(app, api.sync, ({ ownerId, query }) => pullChanges(services, ownerId, query));
};
