import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AI_SCHEMAS, api, ErrorBody, newId, Session } from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from './config';
import { currentRev, migrate, nextRev, openDb, transact } from './db/index';
import { visibleSql } from './db/visible';
import { storeTinyNovel } from './db/visible-fixture';
import { createTestServices } from './testing/index';

describe('app', () => {
  it('answers health without a login and with the version only', async () => {
    const response = await createTestServices().app.request('/healthz');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 'test' });
  });

  it('signs in the local user in dev mode', async () => {
    const { app, ownerId } = createTestServices();
    const response = await app.request('/api/session');
    expect(Session.parse(await response.json()).user.id).toBe(ownerId);
  });

  it('compresses long answers for a browser that takes it', async () => {
    const { app, db, ownerId } = createTestServices();
    storeTinyNovel(db, ownerId, allOrds(10));
    const path = `/api/sync?book=${fixtureIds.book}`;
    const plain = await app.request(path);
    const small = await app.request(path, { headers: { 'accept-encoding': 'gzip' } });
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(small.headers.get('content-encoding')).toBe('gzip');
    const bytes = Buffer.from(await small.arrayBuffer());
    const { upserts } = JSON.parse(gunzipSync(bytes).toString());
    expect(upserts).toEqual(JSON.parse(await plain.text()).upserts);
  });

  it('answers every route: built ones, 501, or a complaint about the input', async () => {
    const { app } = createTestServices();
    for (const def of Object.values(api)) {
      const path = def.path.replace(':id', newId());
      const init = def.method === 'POST' ? { method: 'POST', body: '{}' } : { method: def.method };
      const response = await app.request(path, init);
      expect([200, 400, 404, 501], def.path).toContain(response.status);
      if (response.status !== 200) ErrorBody.parse(await response.json());
    }
  });

  it('answers unknown paths with 404 and broken input with 400', async () => {
    const { app } = createTestServices();
    expect((await app.request('/api/nothing')).status).toBe(404);
    expect((await app.request('/api/sync?book=x')).status).toBe(400);
    expect((await app.request('/api/ops', { method: 'POST', body: 'x' })).status).toBe(400);
  });

  it('only redirects to local paths', async () => {
    const { app } = createTestServices();
    const good = await app.request('/auth/renew?next=/books/1');
    expect([good.status, good.headers.get('location')]).toEqual([302, '/books/1']);
    expect((await app.request('/auth/renew?next=//evil.example')).status).toBe(400);
  });
});

describe('config', () => {
  it('names missing variables and never prints values', () => {
    expect(() => loadConfig({ AUTH_MODE: 'access', ACCESS_TEAM_DOMAIN: 'secret-team' })).toThrow(
      /ACCESS_AUDIENCE: is needed/,
    );
    try {
      loadConfig({ AI_ENGINE: 'cli', CLOUDFLARE_AI_TOKEN: 'secret-token', PORT: 'x' });
    } catch (error) {
      expect(String(error)).not.toContain('secret');
    }
  });

  it('listens on the local machine only without a login', () => {
    const access = {
      AUTH_MODE: 'access',
      ACCESS_TEAM_DOMAIN: 'a',
      ACCESS_AUDIENCE: 'b',
      PUBLIC_URL: 'https://app.example.test',
    };
    expect(loadConfig({}).host).toBe('127.0.0.1');
    expect(loadConfig({ ...access, AI_ENGINE: 'cli', CLAUDE_CONFIG_DIR: '/x' }).host).toBe('0.0.0.0');
    expect(() => loadConfig(access)).toThrow(/AI_ENGINE: fake is only for/);
  });

  it('needs the https address of the app for a login, because changes are accepted only from there', () => {
    const access = {
      AUTH_MODE: 'access',
      ACCESS_TEAM_DOMAIN: 'a',
      ACCESS_AUDIENCE: 'b',
      AI_ENGINE: 'cli',
      CLAUDE_CONFIG_DIR: '/x',
    };
    expect(() => loadConfig(access)).toThrow(/PUBLIC_URL: is needed for AUTH_MODE=access/);
    expect(() => loadConfig({ ...access, PUBLIC_URL: '' })).toThrow(/PUBLIC_URL: is needed/);
    expect(() => loadConfig({ ...access, PUBLIC_URL: 'http://app.example.test' })).toThrow(
      /PUBLIC_URL: must start with https/,
    );
    expect(loadConfig({ PUBLIC_URL: '' }).publicUrl).toBe('http://localhost:5173');
  });
});

describe('database', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });
  const folder = () => {
    const path = mkdtempSync(join(tmpdir(), 'epigraph-test-'));
    folders.push(path);
    return path;
  };

  it('opens with settings that survive a power loss', () => {
    const db = openDb(join(folder(), 'nested', 'epigraph.db'));
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('synchronous', { simple: true })).toBe(2);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('applies each migration once and refuses a changed one', () => {
    const directory = folder();
    const file = join(directory, '0001_first.sql');
    writeFileSync(file, 'CREATE TABLE a (id TEXT) STRICT;');
    const db = openDb(':memory:');
    expect(migrate(db, directory)).toEqual(['0001_first.sql']);
    expect(migrate(db, directory)).toEqual([]);
    writeFileSync(file, 'CREATE TABLE b (id TEXT) STRICT;');
    expect(() => migrate(db, directory)).toThrow(/was changed/);
  });

  it('leaves nothing behind when a migration fails', () => {
    const directory = folder();
    writeFileSync(
      join(directory, '0001_broken.sql'),
      'CREATE TABLE a (id TEXT) STRICT; CREATE TABLE a (id TEXT);',
    );
    const db = openDb(':memory:');
    expect(() => migrate(db, directory)).toThrow();
    expect(db.prepare("SELECT count(*) FROM sqlite_schema WHERE name = 'a'").pluck().get()).toBe(0);
  });

  it('has no dangling references in the schema', () => {
    const { db } = createTestServices();
    expect(db.pragma('foreign_key_check')).toEqual([]);
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .pluck()
      .all() as string[];
    for (const table of tables) {
      for (const key of db.pragma(`foreign_key_list(${table})`) as { table: string }[]) {
        expect(tables, `${table} refers to ${key.table}`).toContain(key.table);
      }
    }
  });

  it('counts changes per owner', () => {
    const { db, ownerId } = createTestServices();
    const before = currentRev(db, ownerId);
    expect(transact(db, () => nextRev(db, ownerId))).toBe(before + 1);
    expect(() =>
      transact(db, () => {
        nextRev(db, ownerId);
        throw new Error('stop');
      }),
    ).toThrow('stop');
    expect(currentRev(db, ownerId)).toBe(before + 1);
  });

  it('has a visibility condition that is valid SQL', () => {
    const { db, ownerId } = createTestServices();
    const sql = `SELECT id FROM recaps WHERE ${visibleSql('recap', 'recaps.id')}`;
    expect(db.prepare(sql).all({ ownerId })).toEqual([]);
  });
});

describe('FakeEngine', () => {
  const request = {
    task: 'recap' as const,
    subject: 'ch-3',
    system: 's',
    prompt: 'p',
    schema: AI_SCHEMAS.recap,
    tier: 'main' as const,
    timeoutMs: 1000,
  };

  it('serves the fixture novel and records the request', async () => {
    const { services } = createTestServices();
    const result = await services.engine.run(request);
    expect(result.ok && result.data.cards.map((card) => card.name)).toContain('Tollbird');
    expect(services.engine.calls).toHaveLength(1);
  });

  it('reports failures as results', async () => {
    const { services } = createTestServices({ engine: { fail: () => 'usage_limit' } });
    expect(await services.engine.run(request)).toMatchObject({ ok: false, reason: 'usage_limit' });
    const missing = await createTestServices().services.engine.run({ ...request, subject: 'ch-99' });
    expect(missing).toMatchObject({ ok: false, reason: 'bad_output', resetsAt: null });
  });
});
