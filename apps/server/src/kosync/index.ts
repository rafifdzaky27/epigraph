import { api, type Id, type KosyncStatus } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

/**
 * The KOReader sync protocol below `/kosync`, with its own login in the headers `X-Auth-User` and `X-Auth-Key`
 * (the client sends the MD5 of the password as key):
 * `GET /users/auth`, `POST /users/create` (always refused, keys are made in Settings),
 * `PUT /syncs/progress`, `GET /syncs/progress/:document`, `GET /healthcheck`.
 */
export const kosyncRoutes = (app: App, _services: Services): void => {
  app.all('/kosync/*', () => notImplemented('kosync'));
};

/**
 * The chapter a position lies in. `progress` is an XPointer whose `DocFragment[n]` counts spine files from 1.
 * When several chapters share a file, the earliest one is taken, so that no unread chapter is suggested.
 */
export const chapterAtPosition = (
  _services: Services,
  _bookId: Id,
  _position: { progress: string; percentage: number },
): Id | null => notImplemented('kosync chapterAtPosition');

export const kosyncStatus = (_services: Services, _ownerId: Id): KosyncStatus =>
  notImplemented('kosync kosyncStatus');

/** Makes a new password and stores only its hash. The old one stops working. */
export const createKosyncKey = (
  _services: Services,
  _ownerId: Id,
): { serverUrl: string; username: string; password: string } => notImplemented('kosync createKosyncKey');

/** The Settings side of kosync, behind the normal login. */
export const kosyncKeyRoutes = (app: App, services: Services): void => {
  route(app, api.createKosyncKey, ({ ownerId }) => createKosyncKey(services, ownerId));
};
