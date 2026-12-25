import { api, type Id, type SyncQuery, type SyncResponse } from '@epigraph/shared';
import { currentRev } from '../db/index';
import { changedRows, visibleIds } from '../db/visible';
import { type App, route } from '../http/route';
import type { Services } from '../services';
import { serverStatus } from '../settings/index';

/** Reads `rev`, rows and ids in one read transaction, so that they belong together. */
export const pullChanges = (services: Services, ownerId: Id, query: SyncQuery): SyncResponse => {
  const { db } = services;
  const bookId = query.book ?? null;
  return db.transaction((): SyncResponse => {
    const rev = currentRev(db, ownerId);
    const unchanged = query.since === rev;
    // A device is ahead of the server only after a backup was restored. It then needs everything again.
    const since = query.since > rev ? 0 : query.since;
    return {
      bookId,
      rev,
      upserts: unchanged ? [] : changedRows(db, ownerId, { bookId, since }),
      visible: unchanged ? null : visibleIds(db, ownerId, bookId),
      status: serverStatus(services, ownerId),
    };
  })();
};

export const syncRoutes = (app: App, services: Services): void => {
  route(app, api.sync, ({ ownerId, query }) => pullChanges(services, ownerId, query));
};
