import { ApiError, api, newId, now } from '@epigraph/shared';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import release from '../../../../package.json' with { type: 'json' };
import { AI_LOGIC } from '../ai-modes';
import type { Config } from '../config';
import { type Db, nextRev, transact } from '../db/index';
import { type App, type AppEnv, route, type User } from '../http/route';
import { painterOf } from '../pictures/painter';
import type { Services } from '../services';
import { ACCESS_HEADER, accessVerifier } from './access';

const DEV_EMAIL = 'reader@localhost';

const findUser = (db: Db, email: string): User | undefined =>
  db.prepare<[string], User>('SELECT id, email, name FROM users WHERE email = ?').get(email);

/** Finds the user of an email address, or creates one together with its settings row. */
export const ensureUser = (db: Db, email: string, name: string): User =>
  transact(db, () => {
    const known = findUser(db, email);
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

/** The first address that passes Access on an empty database owns it. Later unknown ones are refused. */
const userOfEmail = (db: Db, email: string): User | null =>
  transact(db, () => {
    const known = findUser(db, email);
    if (known) return known;
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return null;
    return ensureUser(db, email, 'Reader');
  });

/** In dev mode a page of another site could point its own name at this machine and read everything. */
const isLoopback = (hostname: string) =>
  hostname === '127.0.0.1' || hostname === '[::1]' || /(^|\.)localhost$/.test(hostname);

/**
 * Stops another site from changing data with the reader's login. In dev mode a request without `Origin` does
 * not come from a browser page, and the server listens on this machine only.
 */
const isOwnChange = (c: Context<AppEnv>, config: Config): boolean => {
  const origin = c.req.header('origin');
  const dev = config.auth.mode === 'dev';
  if (dev && origin === undefined) return true;
  if (c.req.header('x-requested-with') !== 'XMLHttpRequest') return false;
  const url = origin ? URL.parse(origin) : null;
  if (!url) return false;
  return url.origin === new URL(config.publicUrl).origin || (dev && isLoopback(url.hostname));
};

/**
 * Sets `user` or stops the request. In `dev` mode only addresses of this machine are answered. In `access` mode the token in `Cf-Access-Jwt-Assertion` is checked against
 * the keys of the team domain, and a missing or invalid one answers 403 not_allowed. So does a change that does
 * not come from the app itself.
 */
export const authenticate = (services: Services) => {
  const { auth } = services.config;
  const verify = auth.mode === 'access' ? accessVerifier(auth.teamDomain, auth.audience) : null;

  const signIn = async (c: Context<AppEnv>): Promise<User | null> => {
    if (!verify) {
      return isLoopback(new URL(c.req.url).hostname) ? ensureUser(services.db, DEV_EMAIL, 'Reader') : null;
    }
    const claims = await verify(c.req.header(ACCESS_HEADER));
    // Service tokens have no email and must not open the app.
    if (claims?.type !== 'app' || typeof claims.email !== 'string' || !claims.email) return null;
    return userOfEmail(services.db, claims.email);
  };

  return createMiddleware<AppEnv>(async (c, next) => {
    const user = await signIn(c);
    const reads = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (!user || (!reads && !isOwnChange(c, services.config))) throw new ApiError('not_allowed');
    c.set('user', user);
    await next();
  });
};

export const authRoutes = (app: App, services: Services): void => {
  route(app, api.session, ({ c }) => {
    const { id, name, email } = c.get('user');
    return {
      user: { id, name, email },
      authMode: services.config.auth.mode,
      features: {
        ask: true,
        upload: true,
        generatePictures: painterOf(services) !== null || services.config.ai.engine === 'fake',
      },
      version: services.config.version,
      release: release.version,
      aiLogic: AI_LOGIC,
    };
  });
  route(app, api.renewSession, ({ c, query }) => {
    // Browsers drop tabs and line breaks from an address and read `\` as `/`, which can turn a path into
    // another host. Only printable ASCII is passed on, which is what `location.pathname` holds.
    const safe = /^[!-~]*$/.test(query.next) && !query.next.includes('\\');
    c.header('cache-control', 'no-store');
    return c.redirect(safe ? query.next : '/', 302);
  });
};
