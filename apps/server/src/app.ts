import { ApiError, api } from '@epigraph/shared';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { authenticate, authRoutes } from './auth/index';
import { bookRoutes } from './books/index';
import { eventRoutes } from './events/index';
import { fileRoutes } from './files/routes';
import { type App, type AppEnv, route } from './http/route';
import { jobRoutes } from './jobs/index';
import { kosyncKeyRoutes, kosyncRoutes } from './kosync/index';
import { opsRoutes } from './ops/index';
import { pictureRoutes } from './pictures/index';
import { questionRoutes } from './pipeline/index';
import { pushRoutes } from './push/index';
import type { Services } from './services';
import { settingsRoutes } from './settings/index';
import { syncRoutes } from './sync/index';

/** Builds the whole HTTP app. It does not listen and does not start the worker, so tests can call it. */
export const createApp = (services: Services): App => {
  const app = new Hono<AppEnv>();

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json(error.toBody(), error.status as 400);
    if (error instanceof HTTPException) return c.json(new ApiError('bad_request').toBody(), error.status);
    // The stack names code only. Messages of unknown errors may hold content, so they stay out of the answer.
    console.error(error);
    return c.json(new ApiError('internal').toBody(), 500);
  });
  app.notFound((c) => c.json(new ApiError('not_found').toBody(), 404));

  // A proxy in front compresses only on its way to the browser, and the uplink of a home server is the slow part.
  // Pictures and the event stream are left out by their type.
  app.use(compress());

  // Without a login: health, and kosync with its own key.
  route(app, api.health, () => {
    services.db.prepare('SELECT 1').get();
    return { version: services.config.version };
  });
  kosyncRoutes(app, services);

  const auth = authenticate(services);
  for (const path of ['/api/*', '/img/*', '/auth/*']) app.use(path, auth);
  authRoutes(app, services);
  syncRoutes(app, services);
  opsRoutes(app, services);
  eventRoutes(app, services);
  bookRoutes(app, services);
  questionRoutes(app, services);
  jobRoutes(app, services);
  fileRoutes(app, services);
  pictureRoutes(app, services);
  kosyncKeyRoutes(app, services);
  settingsRoutes(app, services);
  pushRoutes(app, services);
  return app;
};
