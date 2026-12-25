import { request } from '../api';
import { connect, type PictureEvents } from './connect';
import { createDevice } from './device';

/** The one device of this page. Nothing opens or connects before `start`. */
export const device = createDevice({
  request,
  memory: localStorage,
  caches: globalThis.caches,
  locks: navigator.locks,
  reload: () => location.reload(),
});

let events: PictureEvents | null = null;

/** Every hook calls this. Only the first call connects. */
export const start = (): PictureEvents => {
  events ??= connect(device);
  return events;
};
