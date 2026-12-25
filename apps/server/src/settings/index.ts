import { api, type Id, type ServerStatus } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/** Limits, queue, quota and the reading app connection. Part of every sync answer. Never calls the AI. */
export const serverStatus = (_services: Services, _ownerId: Id): ServerStatus =>
  notImplemented('settings serverStatus');

export const settingsRoutes = (app: App, services: Services): void => {
  route(app, api.status, ({ ownerId }) => serverStatus(services, ownerId));
};
