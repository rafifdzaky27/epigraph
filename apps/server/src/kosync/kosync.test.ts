import { createHash } from 'node:crypto';
import { newId, now } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { createTestServices } from '../testing/index';
import { chapterAtPosition, createKosyncKey, kosyncStatus, linkPositions } from './index';

const DOCUMENT = 'a'.repeat(32);

/** Sections as [spine file, included]. */
const BOOK: [number, boolean][] = [
  [0, false],
  [1, true],
  [2, true],
  [2, true],
  [4, false],
  [5, true],
  [6, false],
];

const setup = () => {
  const context = createTestServices();
  const { services, db, ownerId } = context;
  const bookId = newId();
  const chapters = BOOK.map(() => newId());
  const addBook = () => {
    const fileId = newId();
    db.prepare(
      `INSERT INTO files (id, owner_id, sha256, mime, bytes, created_at) VALUES (?, ?, ?, 'application/epub+zip', 1, ?)`,
    ).run(fileId, ownerId, 'c'.repeat(64), now());
    db.prepare(
      `INSERT INTO books (id, owner_id, state, title, file_id, file_sha256, kosync_document, rev, created_at)
       VALUES (?, ?, 'active', 'Tiny', ?, ?, ?, 1, ?)`,
    ).run(bookId, ownerId, fileId, 'c'.repeat(64), DOCUMENT, now());
    for (const [ord, [spine, included]] of BOOK.entries()) {
      db.prepare(
        `INSERT INTO chapters (id, owner_id, book_id, ord, kind, included, words, spine_index, rev, text)
         VALUES (?, ?, ?, ?, 'chapter', ?, 100, ?, 1, '')`,
      ).run(chapters[ord], ownerId, bookId, ord, included ? 1 : 0, spine);
    }
  };
  const key = createKosyncKey(services, ownerId);
  const headers = {
    'x-auth-user': key.username,
    'x-auth-key': createHash('md5').update(key.password).digest('hex'),
  };
  const put = (body: object, extra: Record<string, string> = headers) =>
    context.app.request('/kosync/syncs/progress', {
      method: 'PUT',
      headers: extra,
      body: JSON.stringify(body),
    });
  const stored = () =>
    db.prepare('SELECT book_id, chapter_id, dismissed FROM kosync_progress').get() as {
      book_id: string | null;
      chapter_id: string | null;
      dismissed: number;
    };
  return { ...context, bookId, chapters, addBook, key, headers, put, stored };
};

const at = (fragment: number) => ({
  document: DOCUMENT,
  progress: `/body/DocFragment[${fragment}]/body/p[1]/text().0`,
  percentage: 0.5,
  device: 'Tablet',
  device_id: 'd1',
});

describe('key', () => {
  it('is stored as a hash and replaced by a new one', async () => {
    const { app, db, services, ownerId, key, headers } = setup();
    const row = JSON.stringify(db.prepare('SELECT * FROM users').get());
    expect(row).not.toContain(key.password);
    expect(row).not.toContain(headers['x-auth-key']);
    expect(key.serverUrl).toBe('http://localhost:5173/kosync');
    expect((await app.request('/kosync/users/auth', { headers })).status).toBe(200);
    expect(createKosyncKey(services, ownerId).username).toBe(key.username);
    const old = await app.request('/kosync/users/auth', { headers });
    expect([old.status, await old.json()]).toEqual([401, { code: 2001, message: 'Unauthorized' }]);
  });

  it('never registers an account and refuses guessing', async () => {
    const { app, headers } = setup();
    expect((await app.request('/kosync/users/create', { method: 'POST', body: '{}' })).status).toBe(402);
    const attempt = (key: string, ip: string) =>
      app.request('/kosync/users/auth', {
        headers: { ...headers, 'x-auth-key': key, 'cf-connecting-ip': ip },
      });
    for (let i = 0; i < 20; i++) expect((await attempt('wrong', 'one')).status).toBe(401);
    expect((await attempt(headers['x-auth-key'], 'one')).status).toBe(429);
    expect((await attempt(headers['x-auth-key'], 'two')).status).toBe(200);
  });

  it('is needed for positions, which stay small', async () => {
    const { put } = setup();
    expect((await put(at(2), {})).status).toBe(401);
    expect((await put({ ...at(2), progress: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await put({ document: DOCUMENT })).status).toBe(403);
  });
});

describe('position', () => {
  it('maps spine files to chapters without running ahead', () => {
    const { services, bookId, chapters, addBook } = setup();
    addBook();
    const chapter = (progress: string, percentage = 0) =>
      chapters.indexOf(chapterAtPosition(services, bookId, { progress, percentage }) ?? '');
    const file = (n: number) => chapter(`/body/DocFragment[${n}]/body`);
    expect([1, 2, 3, 4, 5, 6, 7].map(file)).toEqual([1, 1, 2, 3, 5, 5, 5]);
    // Without a file number the word share is used, held back by one chapter.
    expect(chapter('12', 0.5)).toBe(2);
  });

  it('makes a suggestion and never ticks a chapter', async () => {
    const { db, addBook, put, stored, chapters, published, bookId, headers, app } = setup();
    addBook();
    const response = await put(at(6));
    expect(await response.json()).toMatchObject({ document: DOCUMENT, timestamp: expect.any(Number) });
    expect(stored()).toEqual({ book_id: bookId, chapter_id: chapters[5], dismissed: 0 });
    expect(db.prepare('SELECT count(*) FROM reads').pluck().get()).toBe(0);
    expect(published.map((event) => event.type)).toContain('sync');

    db.exec('UPDATE kosync_progress SET dismissed = 1');
    await put(at(6));
    expect(stored().dismissed).toBe(1);
    await put(at(3));
    expect(stored().dismissed).toBe(0);

    const got = await app.request(`/kosync/syncs/progress/${DOCUMENT}`, { headers });
    expect(await got.json()).toMatchObject({ progress: at(3).progress, device: 'Tablet', device_id: 'd1' });
    const unknown = await app.request(`/kosync/syncs/progress/${'b'.repeat(32)}`, { headers });
    expect(await unknown.json()).toEqual({});
  });

  it('keeps an unknown document until its book arrives', async () => {
    const { services, ownerId, addBook, put, stored, chapters, bookId } = setup();
    await put(at(3));
    expect(stored()).toMatchObject({ book_id: null, chapter_id: null });
    expect(kosyncStatus(services, ownerId)).toMatchObject({
      configured: true,
      lastDevice: 'Tablet',
      unmatchedDocuments: 1,
    });
    addBook();
    linkPositions(services, ownerId, bookId);
    expect(stored()).toMatchObject({ book_id: bookId, chapter_id: chapters[2] });
    expect(kosyncStatus(services, ownerId).unmatchedDocuments).toBe(0);
  });
});

describe('sync application token', () => {
  it('is needed when its audience is set', async () => {
    const { services } = createTestServices();
    services.config = {
      ...services.config,
      auth: { mode: 'access', teamDomain: 'team.example.test', audience: 'a', syncAudience: 's' },
    };
    const { createApp } = await import('../app');
    const response = await createApp(services).request('/kosync/users/auth');
    expect(response.status).toBe(403);
  });
});
