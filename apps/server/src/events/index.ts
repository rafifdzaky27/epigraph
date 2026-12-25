import { api, EVENTS_HEARTBEAT_MS, type Id, type ServerEvent } from '@epigraph/shared';
import { streamSSE } from 'hono/streaming';
import { currentRev } from '../db/index';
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
export const eventRoutes = (app: App, services: Services): void => {
  route(app, api.events, ({ c, ownerId }) => {
    // Without this, some proxies collect the events before they pass them on.
    c.header('x-accel-buffering', 'no');
    return streamSSE(c, async (stream) => {
      const send = (event: ServerEvent) => void stream.writeSSE({ data: JSON.stringify(event) });
      const unsubscribe = services.events.subscribe(ownerId, send);
      const heartbeat = setInterval(() => void stream.write(': still here\n\n'), EVENTS_HEARTBEAT_MS);
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      send({ type: 'sync', rev: currentRev(services.db, ownerId) });
      await closed;
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
};
