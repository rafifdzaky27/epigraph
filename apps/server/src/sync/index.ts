import { api, type Id, type SyncQuery, type SyncResponse } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/** Reads `rev`, rows and ids in one read transaction, so that they belong together. */
export const pullChanges = (_services: Services, _ownerId: Id, _query: SyncQuery): SyncResponse =>
  notImplemented('sync');

export const syncRoutes = (app: App, services: Services): void => {
  route(app, api.sync, ({ ownerId, query }) => pullChanges(services, ownerId, query));
};
