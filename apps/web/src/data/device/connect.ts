import { api, buildUrl, type Id, ServerEvent, SYNC_POLL_MS } from '@epigraph/shared';
import type { Device } from './device';

const RETRY_MIN_MS = 1000;

export interface PictureEvents {
  /** Calls `listener` when something changed about this picture request. */
  subscribe(listener: (requestId: Id) => void): () => void;
}

/**
 * Decides when to sync: when the server says so, when the page is looked at again, when the connection
 * returns, and every 30 seconds while the event stream is closed. A hidden page does nothing.
 */
export const connect = (device: Device): PictureEvents => {
  const pictureListeners = new Set<(requestId: Id) => void>();
  let stream: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = RETRY_MIN_MS;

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
    stream = new EventSource(buildUrl(api.events));
    stream.onopen = () => {
      delay = RETRY_MIN_MS;
    };
    stream.onmessage = (event: MessageEvent<string>) => hear(event.data);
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

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeStream();
    else void device.wake().then(openStream);
  });
  window.addEventListener('focus', () => {
    if (!isStreamOpen()) void device.sync();
  });
  window.addEventListener('online', () => void device.sync());
  window.addEventListener('offline', () => {
    closeStream();
    device.lostConnection();
  });
  setInterval(() => {
    if (!document.hidden && !isStreamOpen()) void device.sync();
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
