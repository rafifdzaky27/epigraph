import { api, buildUrl, type Id, ServerEvent, SYNC_POLL_MS } from '@epigraph/shared';
import type { Device } from './device';

const RETRY_MIN_MS = 1000;
/**
 * A stream can end without a word when the network changes or the computer sleeps, and its heartbeat cannot be
 * seen from here. A new one starts with the current `rev`, so opening it again shows whether anything is missing.
 */
const MAX_SILENCE_MS = 2 * 60_000;

export interface PictureEvents {
  /** Calls `listener` when something changed about this picture request. */
  subscribe(listener: (requestId: Id) => void): () => void;
}

/**
 * Decides when to sync: when the server says so, when the page is looked at again, when the connection
 * returns, and every 30 seconds while the event stream is closed or the last sync has not done everything.
 * A hidden page does nothing.
 */
export const connect = (device: Device): PictureEvents => {
  const pictureListeners = new Set<(requestId: Id) => void>();
  let stream: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = RETRY_MIN_MS;
  let heardAt = 0;

  const isStreamOpen = () => stream?.readyState === EventSource.OPEN;

  const hear = (data: string) => {
    const event = ServerEvent.safeParse(JSON.parse(data));
    // An unknown message comes from a newer server.
    if (!event.success) return;
    if (event.data.type === 'sync') void device.hear(event.data.rev);
    else if (event.data.type === 'status') void device.refreshStatus();
    else for (const listener of pictureListeners) listener(event.data.id);
  };

  const closeStream = () => {
    clearTimeout(retry);
    retry = undefined;
    stream?.close();
    stream = null;
  };

  const openStream = () => {
    if (stream || retry !== undefined || document.hidden || device.link.get().state !== 'online') return;
    heardAt = Date.now();
    stream = new EventSource(buildUrl(api.events));
    stream.onopen = () => {
      delay = RETRY_MIN_MS;
    };
    stream.onmessage = (event: MessageEvent<string>) => {
      heardAt = Date.now();
      hear(event.data);
    };
    stream.onerror = () => {
      closeStream();
      retry = setTimeout(() => {
        retry = undefined;
        openStream();
      }, delay);
      delay = Math.min(delay * 2, SYNC_POLL_MS);
      // The stream does not tell why it ended. The next request does.
      void device.sync();
    };
  };

  const check = (maxSilence: number) => {
    if (!isStreamOpen() || device.isBehind()) void device.sync();
    if (stream && Date.now() - heardAt > maxSilence) {
      closeStream();
      openStream();
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeStream();
    else void device.wake().then(openStream);
  });
  window.addEventListener('focus', () => check(SYNC_POLL_MS));
  window.addEventListener('online', () => void device.sync());
  window.addEventListener('offline', () => {
    closeStream();
    device.lostConnection();
  });
  setInterval(() => {
    if (!document.hidden) check(MAX_SILENCE_MS);
  }, SYNC_POLL_MS);
  device.link.subscribe(openStream);

  device.start();

  return {
    subscribe(listener) {
      pictureListeners.add(listener);
      return () => pictureListeners.delete(listener);
    },
  };
};
