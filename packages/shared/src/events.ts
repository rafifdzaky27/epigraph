import { z } from 'zod';
import { Id } from './ids';
import { Rev } from './sync';

/**
 * Messages of `GET /api/events`. Each one is the JSON in the `data:` field of a server-sent event. They only
 * say that something changed. The device then fetches it.
 */
export const ServerEvent = z.discriminatedUnion('type', [
  /** Data changed. Sync when `rev` is newer than the stored one. Also sent once after connecting. */
  z.object({ type: z.literal('sync'), rev: Rev }),
  /** Job progress, limits or quota changed. Fetch `/api/status`. */
  z.object({ type: z.literal('status') }),
  /** Fetch the picture request again. */
  z.object({ type: z.literal('picture_request'), id: Id }),
]);
export type ServerEvent = z.infer<typeof ServerEvent>;

/** The server sends a comment line this often so that proxies keep the connection open. */
export const EVENTS_HEARTBEAT_MS = 20_000;
/** The device syncs this often while it is visible and the event stream is closed. */
export const SYNC_POLL_MS = 30_000;
