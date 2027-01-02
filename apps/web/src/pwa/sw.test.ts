import { beforeEach, expect, it, vi } from 'vitest';
import { PICTURE_CACHE } from './picture-cache';

type Handler = (options: { event: unknown; request: Request; url: URL }) => Promise<Response>;
const routes: Handler[] = [];
vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: () => undefined,
  createHandlerBoundToURL: () => undefined,
  precacheAndRoute: () => undefined,
}));
vi.mock('workbox-routing', () => ({
  NavigationRoute: class {},
  registerRoute: (_match: unknown, handler?: Handler) => {
    if (handler) routes.push(handler);
  },
}));

const claim = vi.fn(async () => undefined);
const waited: Promise<unknown>[] = [];
const waitUntil = (work: Promise<unknown>) => void waited.push(work);

beforeEach(async () => {
  vi.resetModules();
  routes.length = 0;
  vi.stubGlobal('clients', { claim });
  await import('./sw');
});

it('takes over the page of the first visit, so that no picture goes past it', () => {
  self.dispatchEvent(Object.assign(new Event('activate'), { waitUntil }));
  expect(claim).toHaveBeenCalledTimes(1);
});

it('keeps pictures only where the page can remove them, and never a login page', async () => {
  const stored = new Map<string, Response>();
  const open = vi.fn(async () => ({
    match: async (key: string) => stored.get(key),
    put: async (key: string, response: Response) => void stored.set(key, response),
  }));
  vi.stubGlobal('caches', { open });
  const answer = (type: string) =>
    Object.defineProperty(new Response('x', { headers: { 'content-type': type } }), 'type', {
      value: 'basic',
    });
  const load = async (name: string, type: string) => {
    const fetched = vi.fn(async (_request: unknown, _init: RequestInit) => answer(type));
    vi.stubGlobal('fetch', fetched);
    const url = new URL(`http://localhost/img/${name}`);
    await routes[0]?.({ event: { waitUntil }, request: new Request(url), url });
    await Promise.all(waited);
    return fetched;
  };
  const fetched = await load('one', 'image/webp');
  expect(fetched.mock.calls[0]?.[1]).toEqual({ cache: 'no-store' });
  await load('two', 'text/html');
  expect(open).toHaveBeenCalledWith(PICTURE_CACHE);
  expect([...stored.keys()]).toEqual(['http://localhost/img/one']);
  expect(await load('one', 'image/webp')).not.toHaveBeenCalled();
});

it('shows every message, and opens Settings when it is tapped', async () => {
  const showNotification = vi.fn(async () => undefined);
  const openWindow = vi.fn(async () => undefined);
  vi.stubGlobal('registration', { showNotification });
  vi.stubGlobal('clients', { claim, openWindow, matchAll: async () => [] });
  self.dispatchEvent(Object.assign(new Event('push'), { waitUntil, data: null }));
  expect(showNotification).toHaveBeenCalledWith('Epigraph', expect.objectContaining({ tag: 'Epigraph' }));
  const notification = { close: vi.fn() };
  self.dispatchEvent(Object.assign(new Event('notificationclick'), { waitUntil, notification }));
  await Promise.all(waited);
  expect(notification.close).toHaveBeenCalled();
  expect(openWindow).toHaveBeenCalledWith('/settings');
});
