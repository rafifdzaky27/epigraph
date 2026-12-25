import { api, type Id, type OpsResponse } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/**
 * Applies operations in order, each in its own transaction and only once per `opId`. An operation that is
 * not valid or not allowed is `rejected` and the next one still runs. Afterwards it wakes the job queue and
 * publishes one `sync` event.
 */
export const applyOps = (_services: Services, _ownerId: Id, _ops: unknown[]): OpsResponse =>
  notImplemented('ops');

export const opsRoutes = (app: App, services: Services): void => {
  route(app, api.ops, ({ ownerId, body }) => applyOps(services, ownerId, body.ops));
};
