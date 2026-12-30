import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PICTURE_CACHE } from '../../pwa/picture-cache';
import { preloadPictures } from './preload';
import { createCaches } from './testing';

const wanted = Array.from({ length: 10 }, (_, at) => `/img/${at}`);
let caches: ReturnType<typeof createCaches>;
beforeEach(() => {
  caches = createCaches();
});
afterEach(() => vi.restoreAllMocks());

const options = (load: (address: string) => Promise<boolean>) => ({ caches, load, mayGoOn: () => true });

it('loads only what is missing, a few at a time and in the given order', async () => {
  const cache = await caches.open(PICTURE_CACHE);
  await cache.put(`http://localhost${wanted[1]}`);
  let running = 0;
  let most = 0;
  const loaded: string[] = [];
  await preloadPictures(
    wanted,
    options(async (address) => {
      running += 1;
      most = Math.max(most, running);
      loaded.push(address);
      await Promise.resolve();
      running -= 1;
      return true;
    }),
  );
  expect(loaded).toEqual(wanted.filter((_, at) => at !== 1));
  expect(most).toBe(3);
});

it('stops at the first failure instead of asking for every other picture', async () => {
  const load = vi.fn(async () => false);
  await preloadPictures(wanted, options(load));
  expect(load.mock.calls.length).toBeLessThanOrEqual(3);
});

it('stops when the page is hidden, and leaves a full disk alone', async () => {
  const load = vi.fn(async () => true);
  await preloadPictures(wanted, { ...options(load), mayGoOn: () => load.mock.calls.length < 4 });
  expect(load.mock.calls.length).toBeLessThan(7);
  load.mockClear();
  await preloadPictures(wanted, { ...options(load), estimate: async () => ({ usage: 6, quota: 10 }) });
  expect(load).not.toHaveBeenCalled();
});
