import { request } from '../api';
import { connect, type PictureEvents } from './connect';
import { createDevice } from './device';

/** The one device of this page. Nothing opens or connects before `start`. */
export const device = createDevice({
  request,
  memory: localStorage,
  caches: globalThis.caches,
  locks: navigator.locks,
  async loadPicture(address) {
    // Only the service worker stores pictures. A reader who saves data loads what they look at.
    const { connection } = navigator as { connection?: { saveData?: boolean } };
    if (!navigator.serviceWorker?.controller || connection?.saveData) return false;
    const response = await fetch(address, { priority: 'low' }).catch(() => null);
    // Reading it to the end keeps the number of open requests small.
    await response?.blob().catch(() => null);
    return response?.ok ?? false;
  },
  reload: () => location.reload(),
});

let events: PictureEvents | null = null;

/** Every hook calls this. Only the first call connects. */
export const start = (): PictureEvents => {
  events ??= connect(device);
  return events;
};
