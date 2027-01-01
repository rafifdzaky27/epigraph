import { createHash } from 'node:crypto';
import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  api,
  BookDraft,
  BookText,
  BookUsage,
  type ConfirmBook,
  ErrorBody,
  newId,
  now,
  SyncResponse,
  TEXT_VERSION,
} from '@epigraph/shared';
import {
  buildTinyNovelEpub,
  chapters,
  chapterText,
  fixtureImage,
  PART_TITLES,
} from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_LOGIC } from '../ai-modes';
import { temporaryFolder } from '../epub/test-epub';
import { recordCall } from '../jobs/index';
import { createKosyncKey, kosyncStatus } from '../kosync/index';
import { createTestServices } from '../testing/index';
import { getDraft } from './index';
import { receiveUpload } from './upload';

// The picture module makes the variants. Here one stored file stands for all of them.
vi.mock('../pictures/index', async (original) => ({
  ...(await original<typeof import('../pictures/index')>()),
  describePicture: async () => ({
    palette: { background: '#000000', glow: '#111111', accent: '#eeeeee' },
    backdrop: 'data:image/png;base64,AAAA',
  }),
  storeImage: async (
    services: import('../services').Services,
    ownerId: string,
    image: import('../pictures/index').NewImage,
  ) => {
    const file = await services.files.put(services.db, ownerId, image.data, 'image/png');
    const id = newId();
    services.db
      .prepare(
        `INSERT INTO images (id, owner_id, book_id, origin, always_visible, width, height, blur_file_id,
           thumb_file_id, screen_file_id, original_file_id, rev, created_at)
         VALUES (?, ?, ?, ?, ?, 400, 600, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        id,
        ownerId,
        image.bookId,
        image.origin,
        image.alwaysVisible ? 1 : 0,
        file.id,
        file.id,
        file.id,
        file.id,
        now(),
      );
    return id;
  },
}));

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

const setUp = () => {
  const test = createTestServices({ dataDir: temp.folder });
  const { app, db } = test;
  const upload = (data = buildTinyNovelEpub()) =>
    app.request('/api/books', {
      method: 'POST',
      headers: { 'x-file-name': encodeURIComponent('Gull Rock.epub') },
      body: new Uint8Array(data),
    });
  const draft = async () => BookDraft.parse(await (await upload()).json());
  const post = (path: string, body?: unknown) =>
    app.request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
  const confirm = (book: BookDraft, input: Partial<ConfirmBook> = {}) =>
    post(`/api/books/${book.id}/confirm`, {
      title: book.title,
      author: book.author,
      series: { kind: 'new', name: 'Harrow Quay', number: 1 },
      corrections: [],
      readChapterIds: [],
      aiMode: 'high',
      ...input,
    });
  const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
  const errorOf = async (response: Response) => ErrorBody.parse(await response.json()).error;
  return { ...test, upload, draft, post, confirm, count, errorOf };
};

/** Every chapter and part title of the novel. */
const TITLES = [...chapters.map((chapter) => chapter.title), ...Object.values(PART_TITLES)];
const leaked = (body: unknown) => TITLES.filter((title) => JSON.stringify(body).includes(title));

describe('the text of a book', () => {
  it('sends all chapters of the story with their pictures, and nothing of a draft or a removed book', async () => {
    const { app, draft, confirm, db, errorOf } = setUp();
    const book = await draft();
    const get = (path: string) => app.request(path);
    expect((await get(`/api/books/${book.id}/text`)).status).toBe(404);
    await confirm(book, { readChapterIds: [] });
    const text = BookText.parse(await (await get(`/api/books/${book.id}/text`)).json());
    expect(text).toMatchObject({ bookId: book.id, version: TEXT_VERSION });
    expect(text.chapters.map(({ title }) => title)).toEqual(chapters.map(({ title }) => title));
    expect(text.chapters.flatMap(({ part }) => part ?? [])).toEqual([
      { number: 1, title: PART_TITLES[1] },
      { number: 2, title: PART_TITLES[2] },
    ]);
    for (const [index, { pieces }] of text.chapters.entries()) {
      const words = pieces.flatMap((piece) => (piece.type === 'text' ? [piece.text] : []));
      expect(words.join('\n\n')).toBe(chapterText(chapters[index] as (typeof chapters)[number]));
    }
    const picture = text.chapters.flatMap(({ pieces }) => pieces).find(({ type }) => type === 'picture');
    if (picture?.type !== 'picture') throw new Error('No picture');
    const address = (version: number, file: number) => `/img/books/${book.id}/${version}/${file}`;
    const response = await get(address(TEXT_VERSION, picture.file));
    expect([response.status, response.headers.get('content-type')]).toEqual([200, 'image/png']);
    for (const wrong of [address(TEXT_VERSION, 99), address(TEXT_VERSION + 1, picture.file)]) {
      expect((await errorOf(await get(wrong))).code).toBe('not_found');
    }

    // A section that this version of the reader does not find again keeps its plain words.
    const [first] = text.chapters;
    db.prepare("UPDATE chapters SET anchor = 'gone' WHERE id = ?").run(first?.chapterId);
    const plain = BookText.parse(await (await get(`/api/books/${book.id}/text`)).json());
    expect(plain.chapters[0]?.pieces.map((piece) => piece.type)).toEqual(
      chapters[0]?.paragraphs.map(() => 'text'),
    );
    await app.request(`/api/books/${book.id}`, { method: 'DELETE' });
    expect((await get(address(TEXT_VERSION, picture.file))).status).toBe(404);
  });
});

describe('a novella between two books', () => {
  it.each([2, 3] as const)('keeps its fraction from an EPUB %d file to the library', async (version) => {
    const { draft, confirm, count, db, upload } = setUp();
    for (const [place, number] of [
      ['2.5', 2.5],
      ['0', 0],
      ['.5', 0.5],
      ['1-3', null],
      ['-1', null],
    ] as const) {
      const response = await upload(buildTinyNovelEpub({ version, place }));
      const book = BookDraft.parse(await response.json());
      expect(book.suggestedSeries, place).toEqual({ name: 'Harrow Quay', number });
      if (number === 2.5) {
        expect((await confirm(book, { series: { kind: 'new', name: 'Harrow Quay', number } })).status).toBe(
          200,
        );
        expect(db.prepare('SELECT series_place FROM books WHERE id = ?').pluck().get(book.id)).toBe(2.5);
      }
    }
    expect(count('series')).toBe(1);
    // The place is taken now, and the draft stays for another try.
    const again = await draft();
    const taken = await confirm(again, { series: { kind: 'new', name: 'harrow quay', number: 2.5 } });
    expect(taken.status).toBe(409);
    expect((await confirm(again, { series: { kind: 'new', name: 'harrow quay', number: 3 } })).status).toBe(
      200,
    );
    expect(count('series')).toBe(1);
  });
});

describe('upload', () => {
  it('answers a draft without any chapter title and with the cover', async () => {
    const { upload, count, services } = setUp();
    const response = await upload();
    expect(response.status).toBe(200);
    const body = BookDraft.parse(await response.json());
    // No chapter or part title may appear anywhere in the answer.
    expect(leaked(body)).toEqual([]);
    expect(body.suggestedSeries).toEqual({ name: 'Harrow Quay', number: 1 });
    expect(body.cover?.files.thumb).toBeTruthy();
    expect(body.chapters).toHaveLength(16);
    expect(body.chapters[1]).toMatchObject({ number: 1, title: null, titleHidden: true, included: true });
    expect(body.chapters[1]).toMatchObject({ partTitle: null, partTitleHidden: true });
    expect(body.chapters[15]).toMatchObject({ included: false });
    expect(count('passages')).toBeGreaterThan(14);
    expect(readdirSync(join(services.config.dataDir, 'files')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('hides the titles of a new book also when the reader sees those of the others', async () => {
    const { upload, db } = setUp();
    db.prepare('UPDATE settings SET show_unread_titles = 1').run();
    expect(db.prepare('SELECT count(*) FROM settings').pluck().get()).toBe(1);
    expect(leaked(BookDraft.parse(await (await upload()).json()))).toEqual([]);
  });

  it('answers the same book for the same file', async () => {
    const { draft, upload, confirm, errorOf, count } = setUp();
    const first = await draft();
    expect((await draft()).id).toBe(first.id);
    await confirm(first);
    const again = await upload();
    expect(again.status).toBe(409);
    expect(await errorOf(again)).toMatchObject({ code: 'book_exists', bookId: first.id });
    expect(count('books')).toBe(1);
  });

  it('keeps nothing of a file that is refused', async () => {
    const { upload, errorOf, count, services } = setUp();
    const response = await upload(buildTinyNovelEpub({ drm: true }));
    expect(response.status).toBe(422);
    expect((await errorOf(response)).code).toBe('epub_drm');
    expect(count('books') + count('files')).toBe(0);
    expect(readdirSync(join(services.config.dataDir, 'files'))).toEqual([]);
  });

  it('needs the file name and stops a file over the limit', async () => {
    const { app, services } = setUp();
    expect((await app.request('/api/books', { method: 'POST', body: 'x' })).status).toBe(400);
    const request = new Request('http://localhost/', { method: 'POST', body: 'x'.repeat(100) });
    const path = services.files.tempPath();
    await expect(receiveUpload(request, path, 10)).rejects.toMatchObject({ code: 'file_too_large' });
    expect(existsSync(path)).toBe(false);
  });
});

describe('chapter check', () => {
  const rows = <T>(db: ReturnType<typeof setUp>['db'], sql: string) => db.prepare(sql).all() as T[];

  it('starts a book that was not started yet without any tick or recap', async () => {
    const { draft, confirm, count, services, published } = setUp();
    const book = await draft();
    expect((await confirm(book)).status).toBe(200);
    expect(count('reads')).toBe(0);
    expect(services.jobs.added.map((job) => job.kind)).toEqual(['book_images']);
    expect(published.map((event) => event.type)).toEqual(['sync']);
  });

  it('applies corrections, allows gaps and queues recaps in reading order', async () => {
    const { draft, confirm, db, services } = setUp();
    const book = await draft();
    const id = (ord: number) => book.chapters[ord]?.id as string;
    const response = await confirm(book, {
      corrections: [{ chapterId: id(7), kind: 'chapter', number: 99 }],
      readChapterIds: [id(3), id(0), id(1), id(1)],
    });
    expect(response.status).toBe(200);
    expect(rows(db, 'SELECT kind, number FROM chapters WHERE ord = 7')).toEqual([
      { kind: 'chapter', number: 99 },
    ]);
    expect(
      rows(db, 'SELECT ch.ord FROM reads r JOIN chapters ch ON ch.id = r.chapter_id ORDER BY 1'),
    ).toEqual([{ ord: 0 }, { ord: 1 }, { ord: 3 }]);
    expect(services.jobs.added.filter((job) => job.kind === 'recap').map((job) => job.ord)).toEqual([
      // The last one is made ready before its tick.
      0, 1, 3, 4,
    ]);
    expect(services.jobs.added[0]).toMatchObject({ chapterId: id(0), dedupeKey: `recap:${id(0)}` });
    expect(rows(db, "SELECT ord FROM chapters WHERE recap_state = 'queued' ORDER BY ord")).toHaveLength(3);
  });

  it('says what each mode costs, keeps the choice, and counts what the book used', async () => {
    const { app, db, draft, confirm, ownerId } = setUp();
    const book = await draft();
    const [low, medium, high] = book.estimates.modes;
    expect([low?.mode, medium?.mode, high?.mode]).toEqual(['low', 'medium', 'high']);
    expect(low?.text).toBeGreaterThan(0);
    expect(low?.text).toBeLessThan(medium?.text ?? 0);
    expect(medium?.pictures).toBeLessThan(high?.pictures ?? 0);
    expect(book.estimates.session.text).toBeGreaterThan(0);
    expect((await confirm(book, { aiMode: 'low' })).status).toBe(200);
    expect(rows(db, 'SELECT ai_mode AS mode, ai_logic AS logic FROM books')).toEqual([
      { mode: 'low', logic: AI_LOGIC },
    ]);
    const call = { ownerId, jobId: newId(), bookId: book.id, effort: null, durationMs: 1, windows: [] };
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: 1,
      model: null,
    };
    const text = { ...call, engine: 'claude-cli', task: 'recap', tier: 'main', usage } as const;
    recordCall(db, { ...text, failure: null });
    recordCall(db, { ...call, engine: 'codex', task: 'drawing', tier: 'main', usage: null, failure: null });
    recordCall(db, {
      ...call,
      engine: 'codex',
      task: 'drawing',
      tier: 'main',
      usage: null,
      failure: 'failed',
    });
    recordCall(db, { ...text, bookId: null, failure: null });
    const used = BookUsage.parse(await (await app.request(`/api/books/${book.id}/usage`)).json());
    expect(used).toMatchObject({ mode: 'low', recaps: 0 });
    expect(used.services).toHaveLength(2);
    expect(used.services).toContainEqual(expect.objectContaining({ calls: 0, drawings: 1 }));
    // Two dollars for the input and one for the output, of a week that is worth 160 or 80.
    const share = used.services.find(({ calls }) => calls === 1)?.share ?? 0;
    expect([3 / 160, 3 / 80]).toContain(share);
    expect((await app.request(`/api/books/${newId()}/usage`)).status).toBe(404);
  });

  it('uses a reading position that arrived before the book', async () => {
    const { app, db, draft, confirm, services, ownerId } = setUp();
    const book = await draft();
    const document = db.prepare('SELECT kosync_document FROM books').pluck().get();
    const key = createKosyncKey(services, ownerId);
    const sent = await app.request('/kosync/syncs/progress', {
      method: 'PUT',
      headers: {
        'x-auth-user': key.username,
        'x-auth-key': createHash('md5').update(key.password).digest('hex'),
      },
      body: JSON.stringify({
        document,
        progress: '/body/DocFragment[8]/body',
        percentage: 0.5,
        device: 'Tablet',
      }),
    });
    expect(sent.status).toBe(200);
    expect(kosyncStatus(services, ownerId).unmatchedDocuments).toBe(1);
    expect((await confirm(book)).status).toBe(200);
    expect(kosyncStatus(services, ownerId).unmatchedDocuments).toBe(0);
  });

  it('refuses ticks outside the story and changes nothing', async () => {
    const { draft, confirm, count, db } = setUp();
    const book = await draft();
    for (const readChapterIds of [[book.chapters[15]?.id as string], [newId()]]) {
      expect((await confirm(book, { readChapterIds })).status).toBe(400);
    }
    expect(count('reads') + count('series')).toBe(0);
    expect(db.prepare('SELECT state FROM books').pluck().get()).toBe('draft');
    expect((await confirm(book)).status).toBe(200);
    expect((await confirm(book)).status).toBe(409);
  });

  it('offers the series with the next number and joins it by name', async () => {
    const { draft, confirm, app, upload, count } = setUp();
    await confirm(await draft());
    const { series } = api.listSeries.response.parse(await (await app.request('/api/series')).json());
    expect(series).toMatchObject([{ name: 'Harrow Quay', nextNumber: 2 }]);
    const second = BookDraft.parse(await (await upload(buildTinyNovelEpub({ version: 2 }))).json());
    await confirm(second, { series: { kind: 'new', name: 'harrow quay', number: 2 } });
    expect(count('series')).toBe(1);
  });

  it('shows one title on request, with the name of its part, and remembers it', async () => {
    const { draft, post, app, published } = setUp();
    const book = await draft();
    const chapter = book.chapters[2]?.id as string;
    const response = await post(`/api/chapters/${chapter}/reveal-title`);
    expect(await response.json()).toEqual({
      chapterId: chapter,
      title: 'Low Water',
      partTitle: 'The Long Ebb',
    });
    const reloaded = BookDraft.parse(await (await app.request(`/api/books/${book.id}/draft`)).json());
    expect(leaked(reloaded).sort()).toEqual(['Low Water', 'The Long Ebb']);
    expect(published).toHaveLength(1);
  });

  it('answers the titles of the ticked chapters only and saves nothing', async () => {
    const { upload, services, ownerId } = setUp();
    const draft = BookDraft.parse(await (await upload()).json());
    const ticked = draft.chapters.filter((chapter) => chapter.included).slice(0, 2);
    const titles = (answer: BookDraft) =>
      answer.chapters.filter((chapter) => chapter.title !== null).map((chapter) => chapter.ord);

    const read = new Set(ticked.map((chapter) => chapter.ord));
    expect(titles(getDraft(services, ownerId, draft.id, read))).toEqual([...read]);
    expect(titles(getDraft(services, ownerId, draft.id))).toEqual([]);
  });

  it('discards a draft completely and only a draft', async () => {
    const { draft, app, confirm, count } = setUp();
    const first = await draft();
    const discard = () => app.request(`/api/books/${first.id}/draft`, { method: 'DELETE' });
    expect((await discard()).status).toBe(200);
    expect(count('books') + count('chapters') + count('passages') + count('images')).toBe(0);
    expect((await discard()).status).toBe(404);
    const second = await draft();
    await confirm(second);
    expect((await app.request(`/api/books/${second.id}/draft`, { method: 'DELETE' })).status).toBe(409);
  });

  it('removes a book everywhere, and the same file starts again as a new one', async () => {
    const { draft, app, db, confirm } = setUp();
    const first = await draft();
    const story = first.chapters.filter((chapter) => chapter.included).slice(0, 3);
    await confirm(first, { readChapterIds: story.map((chapter) => chapter.id) });
    const remove = () => app.request(`/api/books/${first.id}`, { method: 'DELETE' });
    expect((await remove()).status).toBe(200);
    expect((await app.request(`/api/sync?book=${first.id}`)).status).toBe(404);
    const { visible } = SyncResponse.parse(await (await app.request('/api/sync')).json());
    expect(visible?.book).toEqual([]);
    expect(db.prepare("SELECT DISTINCT state FROM jobs WHERE state <> 'cancelled'").all()).toEqual([]);
    expect(db.prepare('SELECT count(*) FROM reads').pluck().get()).toBe(0);
    expect((await remove()).status).toBe(404);
    const second = await draft();
    expect(second.id).not.toBe(first.id);
    expect((await confirm(second)).status).toBe(200);
  });

  it('removes only confirmed books', async () => {
    const { draft, app } = setUp();
    const { id } = await draft();
    expect((await app.request(`/api/books/${id}`, { method: 'DELETE' })).status).toBe(404);
  });
});

describe('stored files', () => {
  it('serves visible pictures without a copy in the browser, and never a book', async () => {
    const { draft, app, db } = setUp();
    const book = await draft();
    const picture = await app.request(`/img/${book.cover?.files.thumb}`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get('cache-control')).toBe('private, no-store');
    expect(picture.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(fixtureImage('cover'));

    const epub = db.prepare('SELECT file_id FROM books').pluck().get() as string;
    expect((await app.request(`/img/${epub}`)).status).toBe(404);
    db.prepare('UPDATE images SET always_visible = 0').run();
    expect((await app.request(`/img/${book.cover?.files.thumb}`)).status).toBe(404);
  });

  it('cleans up old files that nothing refers to, and only those', async () => {
    const { draft, services, db, ownerId } = setUp();
    await draft();
    const { files } = services;
    const orphan = await files.put(db, ownerId, new Uint8Array([1]), 'image/png');
    const recent = await files.put(db, ownerId, new Uint8Array([2]), 'image/png');
    const abandoned = files.tempPath();
    writeFileSync(abandoned, 'half');

    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    const kept = (db.prepare('SELECT sha256 FROM files').pluck().all() as string[]).filter(
      (sha) => sha !== recent.sha256,
    );
    db.prepare('UPDATE files SET created_at = ? WHERE id <> ?').run(old.toISOString(), recent.id);
    for (const path of [abandoned, ...kept.map((sha) => files.path(sha))]) utimesSync(path, old, old);
    await files.cleanUp(db);

    expect(existsSync(abandoned)).toBe(false);
    expect(existsSync(files.path(orphan.sha256))).toBe(false);
    expect(existsSync(files.path(recent.sha256))).toBe(true);
    // The book and its cover are still referenced, however old they are.
    for (const sha of kept.filter((hash) => hash !== orphan.sha256)) {
      expect(existsSync(files.path(sha))).toBe(true);
    }
    expect(db.prepare('SELECT count(*) FROM files').pluck().get()).toBe(3);
  });
});
