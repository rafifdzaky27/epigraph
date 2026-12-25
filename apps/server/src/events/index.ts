import { api, type Id, type ServerEvent } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

export interface EventBus {
  /** Tells every open device of the owner. Call it after the transaction, never inside. */
  publish(ownerId: Id, event: ServerEvent): void;
  /** Returns the function that ends the subscription. */
  subscribe(ownerId: Id, listener: (event: ServerEvent) => void): () => void;
}

export const createEventBus = (): EventBus => {
  const listeners = new Map<Id, Set<(event: ServerEvent) => void>>();
  return {
    publish(ownerId, event) {
      for (const listener of listeners.get(ownerId) ?? []) listener(event);
    },
    subscribe(ownerId, listener) {
      const own = listeners.get(ownerId) ?? new Set();
      listeners.set(ownerId, own.add(listener));
      return () => {
        own.delete(listener);
        if (own.size === 0) listeners.delete(ownerId);
      };
    },
  };
};

/** `GET /api/events`: sends `sync` after connecting, then every event, and a heartbeat comment. */
export const eventRoutes = (app: App, _services: Services): void => {
  route(app, api.events, () => notImplemented('events'));
};
