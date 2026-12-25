import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type { App } from './http/route';

/** The built web app, copied next to the server bundle. Missing in development, where Vite serves it. */
const WEB_DIR = join(import.meta.dirname, 'web');

/**
 * Unknown paths below these answer 404 and not the web app. `assets` is here because an old page may ask for
 * a file that an update removed.
 */
const NOT_A_SCREEN = /^\/(api|img|auth|kosync|healthz|assets)(\/|$)/;

export const serveWeb = (app: App): void => {
  const indexFile = join(WEB_DIR, 'index.html');
  if (!existsSync(indexFile)) return;
  const index = readFileSync(indexFile, 'utf8');
  app.use(
    '*',
    serveStatic({
      root: relative(process.cwd(), WEB_DIR),
      onFound: (path, c) => {
        const immutable = path.includes('/assets/');
        c.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  app.get('*', (c, next) => {
    if (NOT_A_SCREEN.test(c.req.path)) return next();
    c.header('cache-control', 'no-cache');
    return c.html(index);
  });
};
