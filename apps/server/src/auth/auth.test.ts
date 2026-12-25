import { api, buildUrl } from '@epigraph/shared';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { loadConfig } from '../config';
import { createTestServices } from '../testing/index';

const TEAM = 'team.example.test';
const APP = 'https://app.example.test';

type Keys = Awaited<ReturnType<typeof generateKeyPair>>;
let keys: Keys;
let foreign: Keys;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  foreign = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256' };
  vi.stubGlobal('fetch', async (url: string | URL) => {
    expect(String(url)).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  });
});
afterAll(() => vi.unstubAllGlobals());

const token = (
  claims: Record<string, unknown> = {},
  options: { key?: Keys; audience?: string; issuer?: string; expires?: string } = {},
) =>
  new SignJWT({ type: 'app', email: 'reader@localhost', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(options.issuer ?? `https://${TEAM}`)
    .setAudience(options.audience ?? 'app-aud')
    .setExpirationTime(options.expires ?? '5m')
    .sign((options.key ?? keys).privateKey);

const accessApp = () => {
  const { services, db } = createTestServices();
  services.config = loadConfig({
    AUTH_MODE: 'access',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUDIENCE: 'app-aud',
    PUBLIC_URL: APP,
    AI_ENGINE: 'cli',
    CLAUDE_CONFIG_DIR: '/nonexistent',
  });
  return { app: createApp(services), db };
};

const session = async (app: ReturnType<typeof accessApp>['app'], jwt?: string) =>
  (await app.request('/api/session', { headers: jwt ? { 'cf-access-jwt-assertion': jwt } : {} })).status;

describe('access token', () => {
  it('lets the known address in', async () => {
    const { app } = accessApp();
    expect(await session(app, await token())).toBe(200);
  });

  it('refuses every other token with 403', async () => {
    const { app } = accessApp();
    const bad = [
      undefined,
      'x.y.z',
      await token({}, { key: foreign }),
      await token({}, { audience: 'sync-aud' }),
      await token({}, { issuer: 'https://other.example.test' }),
      await token({}, { expires: '-5m' }),
      await token({ type: 'org' }),
      await token({ email: undefined, common_name: 'service' }),
      await token({ email: 'stranger@localhost' }),
    ];
    for (const jwt of bad) expect(await session(app, jwt)).toBe(403);
    expect(await session(app)).toBe(403);
    const plain = await app.request('/api/session', {
      headers: { 'cf-access-authenticated-user-email': 'reader@localhost' },
    });
    expect(plain.status).toBe(403);
  });

  it('lets a known login in while the address of the keys does not answer', async () => {
    const { app } = accessApp();
    const working = globalThis.fetch;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const jwt = await token({}, { expires: '24h' });
      expect(await session(app, jwt)).toBe(200);
      vi.stubGlobal('fetch', async () => {
        throw new TypeError('fetch failed');
      });
      vi.setSystemTime(Date.now() + 20 * 60 * 60 * 1000);
      expect(await session(app, jwt)).toBe(200);
      expect(await session(app, await token({}, { key: foreign }))).toBe(403);
    } finally {
      vi.useRealTimers();
      vi.stubGlobal('fetch', working);
    }
  });

  it('gives an empty database to the first address only', async () => {
    const { app, db } = accessApp();
    db.exec('DELETE FROM settings; DELETE FROM users');
    expect(await session(app, await token({ email: 'first@localhost' }))).toBe(200);
    expect(await session(app, await token({ email: 'second@localhost' }))).toBe(403);
    expect(db.prepare('SELECT count(*) FROM users').pluck().get()).toBe(1);
  });
});

describe('changes', () => {
  const post = async (app: ReturnType<typeof accessApp>['app'], headers: Record<string, string>) =>
    (await app.request(buildUrl(api.createKosyncKey), { method: 'POST', headers })).status;

  it('need the request header and the own origin', async () => {
    const { app } = accessApp();
    const jwt = { 'cf-access-jwt-assertion': await token() };
    const own = { ...jwt, origin: APP, 'x-requested-with': 'XMLHttpRequest' };
    expect(await post(app, own)).toBe(200);
    expect(await post(app, { ...jwt, origin: APP })).toBe(403);
    expect(await post(app, { ...jwt, 'x-requested-with': 'XMLHttpRequest' })).toBe(403);
    for (const origin of ['https://evil.example.test', 'http://localhost:5173', 'null']) {
      expect(await post(app, { ...own, origin })).toBe(403);
    }
  });

  it('accept this machine in dev mode and no other site', async () => {
    const { app } = createTestServices();
    const header = { 'x-requested-with': 'XMLHttpRequest' };
    expect(await post(app, { ...header, origin: 'http://127.0.0.1:5173' })).toBe(200);
    expect(await post(app, { ...header, origin: 'https://evil.example.test' })).toBe(403);
    expect(await post(app, { origin: 'http://127.0.0.1:5173' })).toBe(403);
  });
});

describe('dev mode', () => {
  it('answers only under a name of this machine, so that no other site can point its own name here', async () => {
    const { app } = createTestServices();
    const status = async (host: string, path = '/api/session') =>
      (await app.request(`http://${host}${path}`)).status;
    for (const host of ['127.0.0.1:8080', 'localhost:5173', '[::1]:8080', 'app.localhost']) {
      expect(await status(host), host).toBe(200);
    }
    for (const host of ['evil.example.test:8080', '192.168.1.5:8080', 'localhost.example.test']) {
      expect(await status(host), host).toBe(403);
      expect(await status(host, '/img/x'), host).toBe(403);
    }
  });
});

describe('renew', () => {
  it('never leaves the site', async () => {
    const { app } = createTestServices();
    for (const next of ['/\t/evil.example', '/a\\b', '/\r\nx', '/é']) {
      const response = await app.request(`/auth/renew?next=${encodeURIComponent(next)}`);
      expect([response.status, response.headers.get('location')]).toEqual([302, '/']);
    }
    const good = await app.request(`/auth/renew?next=${encodeURIComponent('/books/1?tab=a%20b')}`);
    expect(good.headers.get('location')).toBe('/books/1?tab=a%20b');
    expect(good.headers.get('cache-control')).toBe('no-store');
  });
});
