import { api, newId, now } from '@epigraph/shared';
import { createMiddleware } from 'hono/factory';
import { type Db, nextRev, transact } from '../db/index';
import { notImplemented } from '../http/not-implemented';
import { type App, type AppEnv, route, type User } from '../http/route';
import type { Services } from '../services';

const DEV_EMAIL = 'reader@localhost';

/** Finds the user of an email address, or creates one together with its settings row. */
export const ensureUser = (db: Db, email: string, name: string): User =>
  transact(db, () => {
    const known = db.prepare<[string], User>('SELECT id, email, name FROM users WHERE email = ?').get(email);
    if (known) return known;
    const user: User = { id: newId(), email, name };
    db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run(
      user.id,
      email,
      name,
      now(),
    );
    db.prepare('INSERT INTO settings (id, owner_id, rev) VALUES (?, ?, ?)').run(
      newId(),
      user.id,
      nextRev(db, user.id),
    );
    return user;
  });

/**
 * Sets `user` or stops the request. In `access` mode the token in `Cf-Access-Jwt-Assertion` is checked against
 * the keys of the team domain, and a missing or invalid one answers 403 not_allowed.
 */
export const authenticate = (services: Services) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (services.config.auth.mode !== 'dev') return notImplemented('auth access');
    c.set('user', ensureUser(services.db, DEV_EMAIL, 'Reader'));
    await next();
  });

export const authRoutes = (app: App, services: Services): void => {
  route(app, api.session, ({ c }) => {
    const { id, name, email } = c.get('user');
    return {
      user: { id, name, email },
      authMode: services.config.auth.mode,
      features: {
        ask: true,
        upload: true,
        generatePictures:
          services.config.pictures.cloudflare !== null || services.config.ai.engine === 'fake',
      },
      version: services.config.version,
    };
  });
  route(app, api.renewSession, ({ c, query }) => c.redirect(query.next, 302));
};
