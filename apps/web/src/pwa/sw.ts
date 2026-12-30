/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { PICTURE_PATH, pictureCacheOf } from './picture-cache';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Without this the pictures of the whole first visit go past this worker into the cache of the browser, from
// which the page cannot remove them.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Opens every screen from the device. Paths of the server and of the login always go to the network.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/(api|img|auth|cdn-cgi|kosync|healthz)(\/|$)/],
  }),
);

registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith(PICTURE_PATH),
  async ({ event, request, url }) => {
    const cache = await caches.open(pictureCacheOf(url.pathname));
    const stored = await cache.match(url.href);
    if (stored) return stored;
    // Only this cache may keep a copy, because the page has to remove hidden pictures from it.
    const response = await fetch(request, { cache: 'no-store' });
    // A login page must never be stored as a picture.
    const isPicture = response.headers.get('content-type')?.startsWith('image/') ?? false;
    if (response.status === 200 && response.type === 'basic' && !response.redirected && isPicture) {
      (event as FetchEvent).waitUntil(cache.put(url.href, response.clone()).catch(() => undefined));
    }
    return response;
  },
);

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});
