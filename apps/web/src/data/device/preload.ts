import { pictureCacheOf } from '../../pwa/picture-cache';

/** Few enough to leave the connection to what the reader does. */
const AT_ONCE = 3;
/** The rest of the space belongs to the text and to other apps. */
const MAX_SHARE = 0.5;

export interface PreloadOptions {
  caches: CacheStorage;
  /** Loads one picture through the service worker, which stores it. False when that failed. */
  load(address: string): Promise<boolean>;
  /** False as soon as the page is hidden or the connection is gone. */
  mayGoOn(): boolean;
  estimate?: (() => Promise<StorageEstimate>) | undefined;
}

/**
 * Loads the pictures that are not on the device yet, all of them for the same cache. Ends quietly at the first
 * failure: the next sync goes on. True when nothing is missing any more.
 */
export const preloadPictures = async (
  wanted: readonly string[],
  options: PreloadOptions,
): Promise<boolean> => {
  const { caches, load, mayGoOn, estimate } = options;
  if (!wanted[0]) return true;
  const cache = await caches.open(pictureCacheOf(wanted[0]));
  const stored = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname));
  const missing = wanted.filter((address) => !stored.has(address));
  const { usage = 0, quota = Number.POSITIVE_INFINITY } =
    (await estimate?.().catch((): StorageEstimate => ({}))) ?? {};
  if (missing.length === 0) return true;
  if (usage > quota * MAX_SHARE) return false;
  let isStopped = false;
  const work = async () => {
    for (let next = missing.shift(); next && !isStopped; next = missing.shift()) {
      if (!mayGoOn() || !(await load(next))) isStopped = true;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return !isStopped;
};
