import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type AiDrawingBrief,
  type AiMode,
  type AiPictureCheck,
  type AiVisualFacts,
  DRAWINGS_WAIT_FROM,
  ErrorBody,
  type Id,
  Image,
  newId,
  now,
  type PainterAccount,
  PictureBlock,
  PictureCandidate,
  type PictureFault,
  PictureRequest,
  type PictureTarget,
  type RecapBody,
} from '@epigraph/shared';
import {
  allOrds,
  buildTinyNovelEpub,
  chapters,
  encodePng,
  fixtureCardId,
  fixtureIds,
  fixtureImage,
} from '@epigraph/shared/fixtures/tiny-novel';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDeps, visibleRow } from '../db/visible';
import { insertRow, storeTinyNovel } from '../db/visible-fixture';
import { temporaryFolder } from '../epub/test-epub';
import { JobError, type JobHandler, type JobRun } from '../jobs/index';
import { applyOps } from '../ops/index';
import { createTestServices } from '../testing/index';
import { cardsWithoutPicture } from './card-wishes';
import {
  describePicture,
  pictureQuota,
  runBookImagesJob,
  runGenerateJob,
  runRecapPicturesJob,
  runSearchJob,
} from './index';
import { looksInText } from './looks';
import { removeOrnaments } from './ornaments';
import type { DrawingRequest, Painter } from './painter';
import { portraitsIn } from './portraits';
import { saveRating } from './ratings';
import { resumePictureWork } from './resume';
import { storeImage } from './store';
import { knownFacts, type Subject, subjectOf } from './subject';

// The fake web runs on this machine. Every other private address stays refused.
vi.mock('./address', async (original) => {
  const real = await original<typeof import('./address')>();
  return {
    isPublicAddress: (address: string) => address === '127.0.0.1' || real.isPublicAddress(address),
    isWebPort: () => true,
  };
});

/** Pictures that look different from each other. */
const art = (n: number, width = 400, height = 300) =>
  encodePng(width, height, (x, y) =>
    Math.floor((x * (n + 2)) / width + (y * ((n * 3) % 5)) / height) % 2 === 0
      ? [200 - n * 15, 60 + n * 20, 40]
      : [20, 30 + n * 5, 60 + n * 15],
  );

// The search waits two seconds between requests, and pictures take time to encode.
vi.setConfig({ testTimeout: 30_000 });

interface Web {
  address: string;
  /** Answers by path. */
  pages: Map<string, (response: http.ServerResponse) => void>;
  requests: string[];
  search: { status: number; body: unknown };
  image: { status: number; body: unknown };
  forms: FormData[];
}

let web: Web;
let server: http.Server;
let temp: ReturnType<typeof temporaryFolder>;

beforeEach(async () => {
  temp = temporaryFolder();
  const pages: Web['pages'] = new Map();
  server = http.createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0] as string;
    web.requests.push(request.url ?? '/');
    const page = pages.get(path);
    if (path === '/search') {
      response.writeHead(web.search.status).end(JSON.stringify(web.search.body));
    } else if (page) page(response);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  web = {
    address,
    pages,
    requests: [],
    search: { status: 200, body: { results: [], unresponsive_engines: [] } },
    image: { status: 200, body: {} },
    forms: [],
  };
  // The address of the image service is fixed, so its requests are answered here.
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    if (!String(input).startsWith('https://api.cloudflare.com/')) return realFetch(input, init);
    web.forms.push(init?.body as FormData);
    const { status, body } = web.image;
    const picture = Buffer.from(art(10 + web.forms.length)).toString('base64');
    return Response.json(status === 200 ? { success: true, result: { image: picture } } : body, { status });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  temp.remove();
});

const serve = (path: string, data: Uint8Array, type = 'image/png') =>
  web.pages.set(path, (response) => response.writeHead(200, { 'content-type': type }).end(data));

/** Offers `count` pictures in the search. */
const offer = (count: number, more: object[] = []) => {
  const results = Array.from({ length: count }, (_, n) => {
    serve(`/art-${n}.png`, art(n));
    return {
      url: `${web.address}/page-${n}`,
      img_src: `${web.address}/art-${n}.png`,
      thumbnail_src: null,
      title: `Study ${n} of Tessa Venn, Odile Venn and Pim Venn by Painter ${n} on DeviantArt`,
    };
  });
  web.search.body = {
    results: [...results, ...more],
    unresponsive_engines: [['brave', 'too many requests']],
  };
};

type Check = AiPictureCheck['pictures'][number];

const setUp = (
  options: {
    read?: Iterable<number>;
    /** `art` is the number of a picture from `offer`, which stays the same in every call. */
    check?: (key: string, prompt: string, art: number | null) => Partial<Check> | null;
    facts?: AiVisualFacts;
    brief?: AiDrawingBrief;
    fail?: 'picture_check' | 'visual_facts';
    requestsPerDay?: number;
  } = {},
) => {
  const test = createTestServices({
    dataDir: temp.folder,
    engine: {
      fail: (request) => (request.task === options.fail ? 'usage_limit' : null),
      answer: ({ task, prompt }) => {
        if (task === 'visual_facts') return options.facts;
        if (task === 'drawing_brief') return options.brief;
        if (task !== 'picture_check') return undefined;
        const shown = [...prompt.matchAll(/<picture key="([^"]+)" title="(?:Study (\d+))?/g)];
        const pictures = shown.flatMap(([, key = '', art]): Check[] => {
          const change = options.check?.(key, prompt, art === undefined ? null : Number(art));
          if (change === null) return [];
          return [
            {
              key,
              shows: 'subject_alone',
              mistake: null,
              fit: 5,
              doubt: null,
              verdict: 'safe',
              description: 'A girl on a rock',
              // Whoever has read only the prologue cannot name Chapter 1.
              chapters: [prompt.includes('<chapter key="ch-1"') ? 'ch-1' : 'ch-0'],
              names: [],
              closeToReference: false,
              contrary: null,
              foreign: null,
              ...change,
            },
          ];
        });
        return { pictures };
      },
    },
  });
  const { services, db, ownerId, app } = test;
  storeTinyNovel(db, ownerId, options.read ?? allOrds());
  services.config.pictures = {
    searxngUrl: web.address,
    searchGapMs: 0,
    codex: null,
    cloudflare: { accountId: 'account', token: 'test-token' },
    requestsPerDay: options.requestsPerDay ?? 20,
  };
  const run = (handler: JobHandler, change: Partial<JobRun> = {}) =>
    handler(
      {
        id: newId(),
        ownerId,
        kind: 'picture_search',
        bookId: fixtureIds.book,
        chapterId: null,
        targetId: null,
        attempt: 1,
        signal: new AbortController().signal,
        ...change,
      },
      services,
    );
  const post = (path: string, body: unknown = {}) =>
    app.request(path, { method: 'POST', body: JSON.stringify(body) });
  const get = async (id: Id) =>
    PictureRequest.parse(await (await app.request(`/api/pictures/requests/${id}`)).json());
  const start = async (kind: 'search' | 'generate', target: PictureTarget, more: object = {}) => {
    const response = await post(`/api/pictures/${kind}`, {
      target,
      ...(kind === 'search' ? { fresh: false } : { anotherAngleOf: null }),
      ...more,
    });
    expect(response.status).toBe(202);
    return PictureRequest.parse(await response.json());
  };
  const search = async (target: PictureTarget, more: object = {}) => {
    const { id } = await start('search', target, more);
    await run(runSearchJob, { targetId: id });
    return get(id);
  };
  const generate = async (target: PictureTarget, more: object = {}) => {
    const { id } = await start('generate', target, more);
    await run(runGenerateJob, { targetId: id });
    return get(id);
  };
  const untick = (ord: number) =>
    db.prepare('DELETE FROM reads WHERE chapter_id = ?').run(fixtureIds.chapter(ord));
  const errorOf = async (response: Response) => ErrorBody.parse(await response.json()).error.code;
  return { ...test, run, post, get, start, search, generate, untick, errorOf };
};

const tessa = fixtureCardId('Tessa Venn');
const odile = fixtureCardId('Odile Venn');
const pim = fixtureCardId('Pim Venn');
const card: PictureTarget = { type: 'card', cardId: tessa };
/** The stored picture in the answer to a choice or a link. */
const imageIn = async (response: Response) =>
  Image.parse(((await response.json()) as { image: unknown }).image);
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'no error',
    (error: unknown) => (error instanceof JobError ? error.code : String(error)),
  );

describe('describePicture', () => {
  it('gives a small background and dark colours for every picture', async () => {
    for (const data of [fixtureImage('cover'), fixtureImage('map'), fixtureImage('ornament'), art(3)]) {
      const { palette, backdrop } = await describePicture(data);
      expect(backdrop).toMatch(/^data:image\/webp;base64,/);
      expect(backdrop.length).toBeLessThan(4096);
      const light = (hex: string) =>
        Math.max(...[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)));
      expect(light(palette.background)).toBeLessThan(40);
      expect(light(palette.accent)).toBeGreaterThan(180);
    }
  });

  it('takes the page from the whole picture and the accent from its most vivid part', async () => {
    // A large pale sky above a small orange sunset.
    const { palette } = await describePicture(
      encodePng(300, 400, (_, y) => (y < 300 ? [120, 145, 190] : [240, 160, 40])),
    );
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(palette.accent.slice(at, at + 2), 16));
    expect(r).toBeGreaterThan(200);
    expect(r).toBeGreaterThan(g as number);
    expect(g).toBeGreaterThan(b as number);
  });

  it('refuses what is not a picture, a cut off picture and SVG', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const cut = fixtureImage('map').subarray(0, 900);
    for (const data of [svg, cut, Buffer.from('hello')]) {
      await expect(describePicture(data)).rejects.toMatchObject({ code: 'image_unavailable' });
    }
  });
});

describe('search', () => {
  it('stores candidates with artist and source and drops unrelated ones', async () => {
    offer(3);
    const { search, services } = setUp({
      check: (key) => (key === 'picture-2' ? { verdict: 'unrelated' } : {}),
    });
    const request = await search(card);
    expect(request.state).toBe('done');
    expect(request.candidates).toHaveLength(2);
    expect(request.candidates[0]).toMatchObject({
      origin: 'fanart',
      blurOnly: false,
      artist: 'Painter 0',
      sourceName: '127.0.0.1',
      sourceUrl: `${web.address}/page-0`,
      width: 400,
      height: 300,
    });
    const asked = new URL(web.requests[0] as string, web.address).searchParams;
    expect(asked.get('q')).toBe('Tessa Venn Harrow Quay fan art');
    expect(services.engine.calls[0]?.images).toHaveLength(3);
  });

  it('hides everything that is not clearly safe until the reader asks', async () => {
    offer(6);
    const changes: Record<string, Partial<Check> | null> = {
      'picture-1': { verdict: 'doubtful' },
      'picture-2': { verdict: 'spoiler' },
      // No answer, no known chapter, and a name the reader has not met.
      'picture-3': null,
      'picture-4': { chapters: ['ch-99'] },
      'picture-5': { description: 'A girl next to Morgarath' },
    };
    const { search, app, post, errorOf } = setUp({
      check: (key) => changes[key] ?? (key in changes ? null : {}),
    });
    const { candidates } = await search(card);
    expect(candidates.map((item) => item.blurOnly)).toEqual([true, true, true, true, true, false]);
    const hidden = candidates[0] as (typeof candidates)[number];
    expect(hidden).toMatchObject({
      files: { thumb: null, screen: null, original: null },
      description: null,
      sourceUrl: null,
    });
    expect((await app.request(`/img/${hidden.files.blur}`)).status).toBe(200);
    const refused = await post(`/api/pictures/candidates/${hidden.id}/choose`, { as: 'hero' });
    expect(await errorOf(refused)).toBe('content_hidden');

    const revealed = await post(`/api/pictures/candidates/${hidden.id}/reveal`);
    const shown = PictureCandidate.parse(await revealed.json());
    expect(shown).toMatchObject({ blurOnly: false, sourceUrl: `${web.address}/page-0` });
    expect((await app.request(`/img/${shown.files.thumb}`)).status).toBe(200);
  });

  it('sends the AI nothing from chapters that are not ticked', async () => {
    offer(1);
    for (const last of [1, 4, 8]) {
      const { search, services, db } = setUp({ read: allOrds(last) });
      db.prepare("UPDATE card_facts SET text = text || ' FACT-' || chapter_id").run();
      await search(card);
      const { prompt = '', system = '' } = services.engine.calls[0] ?? {};
      expect(prompt).toContain(`FACT-${fixtureIds.chapter(1)}`);
      for (const { ord, marker } of chapters.filter((chapter) => chapter.ord > last)) {
        expect(prompt + system).not.toContain(`FACT-${fixtureIds.chapter(ord)}`);
        expect(prompt + system).not.toContain(marker);
      }
    }
  });

  it('does not take whoever saved a picture on Pinterest for its artist', async () => {
    offer(3);
    const body = web.search.body as { results: { author: string; engine?: string }[] };
    const [saved, handle, plain] = body.results;
    if (!saved || !handle || !plain) throw new Error('The search offers three pictures');
    Object.assign(saved, {
      author: 'Some Keeper (keeper7)',
      engine: 'pinterest',
      title: 'Study 0 of Tessa Venn',
    });
    Object.assign(handle, { author: 'jodoe (Jo Doe)', engine: 'artstation' });
    Object.assign(plain, { author: 'JoDoe', engine: 'deviantart' });
    const { candidates } = await setUp().search(card);
    expect(candidates.map((item) => item.artist).sort()).toEqual(['Jo Doe', 'JoDoe', null]);
  });

  it('takes the artist from the end of a title and holds it back with the picture', async () => {
    offer(2);
    const body = web.search.body as { results: { title: string }[] };
    for (const result of body.results) {
      result.title = 'Saved by the hand of the keeper by Jo Doe on DeviantArt';
    }
    const { search, post } = setUp({
      check: (key) => (key === 'picture-1' ? { verdict: 'spoiler' } : {}),
    });
    const { candidates } = await search(card);
    expect(candidates.map((item) => item.artist)).toEqual([null, 'Jo Doe']);
    const shown = await post(`/api/pictures/candidates/${candidates[0]?.id}/reveal`);
    expect(await shown.json()).toMatchObject({ artist: 'Jo Doe' });
  });

  it('ends without telling the AI anything when a chapter is unticked while pictures load', async () => {
    offer(2);
    const { start, run, services, untick, db, ownerId } = setUp({ read: allOrds(6) });
    const name = { id: newId(), owner_id: ownerId, card_id: tessa, created_at: now() };
    insertRow(db, 'card_names', { ...name, name: 'Zephyrine', role: 'name' });
    setDeps(db, 'card_name', name.id, [fixtureIds.chapter(6)]);
    const { id } = await start('search', card);
    web.pages.set('/art-0.png', (response) => {
      untick(6);
      response.writeHead(200, { 'content-type': 'image/png' }).end(art(0));
    });
    expect(await codeOf(run(runSearchJob, { targetId: id }))).toBe('ai_cancelled');
    expect(services.engine.calls).toEqual([]);
  });

  it('answers with the stored result and searches again only when asked', async () => {
    offer(1);
    const { search, start, services } = setUp();
    const first = await search(card);
    expect((await start('search', card)).id).toBe(first.id);
    expect(services.jobs.added).toHaveLength(1);
    await search(card, { fresh: true });
    expect(web.requests.filter((url) => url.startsWith('/search'))).toHaveLength(2);
  });

  it('goes on when single pictures are broken, private, too large or copies', async () => {
    serve('/page.png', Buffer.from('<html>'), 'image/png');
    serve('/small.png', art(5));
    web.pages.set('/large.png', (response) =>
      response.writeHead(200, { 'content-length': String(64 * 1024 * 1024) }).end(),
    );
    web.pages.set('/inside.png', (response) =>
      response.writeHead(302, { location: 'http://10.0.0.1/secret.png' }).end(),
    );
    serve('/copy.png', await sharp(art(0)).resize(300).png().toBuffer());
    const hit = (img_src: string, thumbnail_src: string | null = null) => ({
      url: `${web.address}/somewhere`,
      img_src: img_src.startsWith('/') ? web.address + img_src : img_src,
      thumbnail_src,
      title: 'Tessa Venn',
    });
    offer(1, [
      hit('/page.png'),
      hit('/missing.png', `${web.address}/small.png`),
      hit('/large.png'),
      hit('/inside.png'),
      hit('/copy.png'),
      hit('http://192.168.1.1/a.png'),
      hit('data:image/png;base64,AAAA'),
      { nonsense: true },
    ]);
    const { candidates } = await setUp().search(card);
    expect(candidates).toHaveLength(2);
  });

  it('asks for another try when every engine is blocked', async () => {
    web.search.body = { results: [], unresponsive_engines: [['brave', 'too many requests']] };
    const { start, run, db } = setUp();
    const { id } = await start('search', card);
    const failure = await run(runSearchJob, { targetId: id }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'search_blocked', retry: true });
    web.search = { status: 429, body: {} };
    expect(await codeOf(run(runSearchJob, { targetId: id }))).toBe('search_blocked');
    expect(db.prepare('SELECT count(*) FROM picture_searches').pluck().get()).toBe(0);
  });

  it('pauses with the Claude limit instead of showing unchecked pictures', async () => {
    offer(1);
    const { start, run, get } = setUp({ fail: 'picture_check' });
    const { id } = await start('search', card);
    expect(await codeOf(run(runSearchJob, { targetId: id }))).toBe('ai_usage_limit');
    expect((await get(id)).candidates).toEqual([]);
  });

  it('refuses hidden targets and a book without a tick', async () => {
    const { post, errorOf } = setUp({ read: [] });
    const ask = (target: PictureTarget) => post('/api/pictures/search', { target, fresh: false });
    expect(await errorOf(await ask(card))).toBe('not_found');
    expect(await errorOf(await ask({ type: 'book', bookId: fixtureIds.book }))).toBe('nothing_read');
  });
});

describe('choosing', () => {
  it('makes a candidate the main picture of its card and hides it with its chapters', async () => {
    offer(1);
    const { search, post, get, db, ownerId, untick } = setUp({
      check: () => ({ chapters: ['ch-1', 'ch-4'] }),
    });
    const request = await search(card);
    const candidate = request.candidates[0];
    const choose = async () =>
      imageIn(await post(`/api/pictures/candidates/${candidate?.id}/choose`, { as: 'hero' }));
    const image = await choose();
    expect(image).toMatchObject({ origin: 'fanart', artist: 'Painter 0', files: candidate?.files });
    expect(new Set(image.deps)).toEqual(new Set([1, 4].map(fixtureIds.chapter)));
    expect((await choose()).id).toBe(image.id);
    expect(visibleRow(db, ownerId, 'card', tessa)?.data.heroImageId).toBe(image.id);

    untick(4);
    expect(visibleRow(db, ownerId, 'image', image.id)).toBeNull();
    expect((await get(request.id)).candidates).toEqual([]);
  });

  it('hides a picture with the chapter that gave the card its name, or a fact its dependency', async () => {
    offer(2);
    const { search, post, db, ownerId, untick } = setUp({
      read: allOrds(6),
      check: (key) => ({
        chapters: ['ch-1'],
        description: key === 'picture-1' ? 'Zephyrine by the sea' : 'A rock in the sea',
      }),
    });
    const id = newId();
    insertRow(db, 'card_names', {
      id,
      owner_id: ownerId,
      card_id: tessa,
      name: 'Zephyrine',
      role: 'name',
      created_at: now(),
    });
    setDeps(db, 'card_name', id, [fixtureIds.chapter(6)]);
    const fact = visibleRow(db, ownerId, 'card', tessa)?.data.facts[0];
    expect(fact?.chapterId).toBe(fixtureIds.chapter(1));
    setDeps(db, 'card_fact', fact?.id ?? '', [fixtureIds.chapter(1), fixtureIds.chapter(5)]);

    const request = await search(card);
    expect(web.requests.some((path) => path.includes('Zephyrine'))).toBe(true);
    expect(request.candidates).toHaveLength(2);
    for (const candidate of request.candidates) {
      const image = await imageIn(
        await post(`/api/pictures/candidates/${candidate.id}/choose`, { as: 'hero' }),
      );
      expect(image.deps).toEqual(expect.arrayContaining([1, 5, 6].map(fixtureIds.chapter)));
      untick(6);
      expect(visibleRow(db, ownerId, 'image', image.id)).toBeNull();
      db.prepare('INSERT INTO reads (owner_id, chapter_id, at) VALUES (?, ?, ?)').run(
        ownerId,
        fixtureIds.chapter(6),
        now(),
      );
    }
  });

  it('hides a description with the chapter of an alias in it, also when the AI names another chapter', async () => {
    offer(1);
    const { search, get, db, ownerId, untick } = setUp({
      read: allOrds(6),
      check: () => ({ chapters: ['ch-1'], description: 'The girl they call Tideborn' }),
    });
    const alias = { id: newId(), owner_id: ownerId, card_id: tessa, created_at: now() };
    insertRow(db, 'card_names', { ...alias, name: 'Tideborn', role: 'alias' });
    setDeps(db, 'card_name', alias.id, [fixtureIds.chapter(6)]);
    const fact = { id: newId(), owner_id: ownerId, card_id: tessa, created_at: now() };
    insertRow(db, 'card_facts', { ...fact, chapter_id: fixtureIds.chapter(6), text: 'Called Tideborn.' });
    setDeps(db, 'card_fact', fact.id, [fixtureIds.chapter(6)]);
    const { id, candidates } = await search(card);
    expect(candidates.map((item) => item.description)).toEqual(['The girl they call Tideborn']);
    untick(6);
    expect((await get(id)).candidates).toEqual([]);
  });

  it('gives the book a new hero with its colours, and a recap block another picture', async () => {
    offer(1);
    const { search, post, db, ownerId } = setUp();
    const { candidates } = await search({ type: 'book', bookId: fixtureIds.book });
    const response = await post(`/api/pictures/candidates/${candidates[0]?.id}/choose`, { as: 'hero' });
    const image = await imageIn(response);
    const book = visibleRow(db, ownerId, 'book', fixtureIds.book)?.data;
    expect(book?.hero?.imageId).toBe(image.id);
    expect(book?.palette).toEqual(image.palette);
    expect(book?.backdrop).toMatch(/^data:image\/webp/);
  });
});

describe('paste a link', () => {
  const paste = (test: ReturnType<typeof setUp>, url: string) =>
    test.post('/api/pictures/link', { target: card, url, artist: 'Someone' });

  it('stores the picture with its source and uses it', async () => {
    serve('/mine.jpg', await sharp(art(2)).jpeg().toBuffer(), 'text/plain');
    const test = setUp();
    const image = await imageIn(await paste(test, `${web.address}/mine.jpg`));
    expect(image).toMatchObject({
      origin: 'link',
      artist: 'Someone',
      sourceUrl: `${web.address}/mine.jpg`,
      deps: [],
    });
    expect(visibleRow(test.db, test.ownerId, 'card', tessa)?.data.heroImageId).toBe(image.id);
  });

  it('refuses pages, private addresses and redirects to them', async () => {
    serve('/page', Buffer.from('<html></html>'), 'image/png');
    for (const [path, location] of [
      ['/to-router', 'http://192.168.1.1/a.png'],
      ['/to-file', 'file:///etc/passwd'],
      ['/loop', '/loop'],
    ] as const) {
      web.pages.set(path, (response) => response.writeHead(302, { location }).end());
    }
    const test = setUp();
    const addresses = [
      ...['/page', '/to-router', '/to-file', '/loop', '/missing'].map((path) => web.address + path),
      'http://169.254.169.254/latest',
      'http://[::1]/a.png',
      'http://0x0a000001/a.png',
      'http://name:secret@example.com/a.png',
    ];
    for (const url of addresses) {
      expect([url, await test.errorOf(await paste(test, url))]).toEqual([url, 'image_unavailable']);
    }
    expect(test.db.prepare("SELECT count(*) FROM images WHERE origin = 'link'").pluck().get()).toBe(0);
  });
});

describe('generation', () => {
  const facts: AiVisualFacts = {
    facts: [
      { fact: 'The subject has salt-white hair', chapter: 'ch-1', quote: 'salt-white hair cut short' },
      { fact: 'The subject wears a crown', chapter: 'ch-1', quote: 'a crown of stars' },
      { fact: 'The subject stands with Morgarath', chapter: 'ch-1', quote: 'small for it' },
    ],
    unknown: [],
  };

  it('uses proven facts and two safe references, and offers four pictures', async () => {
    offer(3);
    const { generate, services, db, ownerId } = setUp({
      facts,
      // The first picture of the search may be a spoiler, so it must not be a reference.
      check: (_key, _prompt, art) => (art === 0 ? { verdict: 'doubtful' } : {}),
    });
    const request = await generate(card);
    expect(request.state).toBe('done');
    expect(request.candidates).toHaveLength(4);
    expect(request.candidates.every((item) => item.origin === 'ai' && !item.blurOnly)).toBe(true);
    expect(request.references.map((image) => image.artist).sort()).toEqual(['Painter 1', 'Painter 2']);
    expect(web.forms).toHaveLength(4);
    const form = web.forms[0] as FormData;
    const prompt = String(form.get('prompt'));
    expect(prompt).toContain('salt-white hair');
    expect(prompt).not.toMatch(/crown|Morgarath|Tessa/);
    expect(form.get('input_image_1')).toBeInstanceOf(Blob);
    expect(form.get('input_image_2')).toBeNull();
    expect(new Set(web.forms.map((item) => item.get('seed'))).size).toBe(4);
    expect(pictureQuota(services, ownerId)).toMatchObject({ used: 1, limit: 20 });
    const roles = visibleRow(db, ownerId, 'card', tessa)?.data.images.filter(
      ({ role }) => role === 'reference',
    );
    expect(roles).toHaveLength(2);
  });

  it('keeps the references for another angle', async () => {
    offer(2);
    const { generate } = setUp({ facts });
    const first = await generate(card);
    const searches = web.requests.length;
    const second = await generate(card, { anotherAngleOf: first.id });
    expect(second.id).not.toBe(first.id);
    expect(second.references).toEqual(first.references);
    expect(web.requests).toHaveLength(searches);
    expect(String(web.forms[4]?.get('prompt'))).toContain('from a different side');
  });

  it('says in the stored picture what it was based on', async () => {
    const { generate, post, services } = setUp({ facts });
    services.config.pictures.searxngUrl = null;
    const { candidates, references } = await generate(card);
    expect(references).toEqual([]);
    const response = await post(`/api/pictures/candidates/${candidates[0]?.id}/choose`, { as: 'gallery' });
    const image = await imageIn(response);
    expect(image.generated).toEqual({ referenceImageIds: [], closeToReference: false, textOnly: true });
  });

  it('sends nothing to the image service after a chapter behind the facts was unticked', async () => {
    offer(1);
    const { start, run, untick } = setUp({ facts });
    const { id } = await start('generate', card);
    web.pages.set('/art-0.png', (response) => {
      // The AI has read the chapters already. The check of the references does not start any more.
      untick(1);
      response.writeHead(200, { 'content-type': 'image/png' }).end(art(0));
    });
    expect(await codeOf(run(runGenerateJob, { targetId: id }))).toBe('ai_cancelled');
    expect(web.forms).toHaveLength(0);
  });

  it('stops between two generated pictures when a chapter is unticked', async () => {
    const test = setUp({ facts });
    test.services.config.pictures.searxngUrl = null;
    const { id } = await test.start('generate', card);
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const response = await answer(input, init);
      test.untick(1);
      return response;
    });
    const checks = () => test.services.engine.calls.filter((call) => call.task === 'picture_check').length;
    expect(await codeOf(test.run(runGenerateJob, { targetId: id }))).toBe('ai_cancelled');
    expect(web.forms).toHaveLength(2);
    expect(checks()).toBe(0);
  });

  it('works from the text alone when the search is blocked', async () => {
    web.search.status = 503;
    const { candidates, references } = await setUp({ facts }).generate(card);
    expect([candidates.length, references.length]).toEqual([4, 0]);
  });

  it('hides the pictures when they could not be checked', async () => {
    const { generate, services } = setUp({ facts, fail: 'picture_check' });
    services.config.pictures.searxngUrl = null;
    const { candidates } = await generate(card);
    expect(candidates.map((item) => item.blurOnly)).toEqual([true, true, true, true]);
  });

  it('counts only requests that reached the image service, and stops at the limit', async () => {
    const test = setUp({ facts, fail: 'visual_facts', requestsPerDay: 1 });
    const used = () => pictureQuota(test.services, test.ownerId).used;
    const { id } = await test.start('generate', card);
    expect(used()).toBe(1);
    const book: PictureTarget = { type: 'book', bookId: fixtureIds.book };
    const refused = await test.post('/api/pictures/generate', { target: book, anotherAngleOf: null });
    expect(refused.status).toBe(429);
    expect(ErrorBody.parse(await refused.json()).error.resetsAt).toEqual(expect.any(String));

    expect(await codeOf(test.run(runGenerateJob, { targetId: id }))).toBe('ai_usage_limit');
    test.db.prepare("UPDATE picture_requests SET state = 'failed' WHERE id = ?").run(id);
    expect(used()).toBe(0);
    expect(web.forms).toHaveLength(0);
  });

  it('tells the reader when Cloudflare refuses, and counts no request for it', async () => {
    web.image = { status: 429, body: { success: false, errors: [{ code: 4006, message: 'used up' }] } };
    const { start, run, post, services, ownerId, db } = setUp({ facts });
    services.config.pictures.searxngUrl = null;
    const { id } = await start('generate', card);
    expect(await codeOf(run(runGenerateJob, { targetId: id }))).toBe('picture_quota');
    db.prepare("UPDATE picture_requests SET state = 'failed' WHERE id = ?").run(id);
    expect(pictureQuota(services, ownerId)).toMatchObject({
      used: 0,
      limit: 20,
      refusedUntil: expect.any(String),
    });
    const again = await post('/api/pictures/generate', { target: card, anotherAngleOf: null });
    expect(again.status).toBe(429);
  });

  it('asks for another try when the image service fails', async () => {
    web.image = { status: 500, body: { success: false, errors: [] } };
    const { start, run, services } = setUp({ facts });
    services.config.pictures.searxngUrl = null;
    const { id } = await start('generate', card);
    const failure = await run(runGenerateJob, { targetId: id }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'generation_unavailable', retry: true });
  });
});

describe('pictures of a recap', () => {
  const withWish = (test: ReturnType<typeof setUp>, cardId: Id | null) => {
    const { db } = test;
    const recap = db
      .prepare('SELECT id, body FROM recaps WHERE chapter_id = ?')
      .get(fixtureIds.chapter(1)) as { id: Id; body: string };
    const body = JSON.parse(recap.body) as RecapBody;
    const blocks = body.blocks.filter((block) => block.type !== 'picture');
    const wish = {
      blockId: newId(),
      afterBlockId: blocks[0]?.id,
      cardId,
      subject: cardId === null ? 'scene' : 'place',
      caption: 'A girl reads a ledger',
      search: 'girl ledger',
    };
    db.prepare("UPDATE recaps SET body = ?, wishes = ?, pictures_state = 'searching' WHERE id = ?").run(
      JSON.stringify({ ...body, blocks }),
      JSON.stringify([wish]),
      recap.id,
    );
    const work = (change: Partial<JobRun> = {}) =>
      test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: recap.id, ...change });
    const read = () => visibleRow(db, test.ownerId, 'recap', recap.id)?.data;
    return { wish, work, read };
  };

  it('puts safe fan art below the point it explains', async () => {
    offer(2);
    const test = setUp({ check: (_key, _prompt, art) => (art === 0 ? { verdict: 'spoiler' } : {}) });
    const { wish, work, read } = withWish(test, null);
    await work();
    const recap = read();
    expect(recap?.picturesState).toBe('done');
    expect(recap?.body?.blocks[1]).toMatchObject({
      type: 'picture',
      id: wish.blockId,
      caption: wish.caption,
    });
    const calls = web.requests.length;
    await work();
    expect(web.requests).toHaveLength(calls);
  });

  it('stops when the recap is hidden, and starts again with the chapter that it cites', async () => {
    offer(1);
    const test = setUp({ read: allOrds(6) });
    const { wish, work, read } = withWish(test, null);
    const { db, ownerId, services } = test;
    const recapId = read()?.id as Id;
    const others = [2, 3].map((n) => ({ ...wish, blockId: newId(), search: `more ${n}` }));
    db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?').run(JSON.stringify([wish, ...others]), recapId);
    // It cites the prologue, which is unticked while the first picture loads.
    setDeps(db, 'recap', recapId, [fixtureIds.chapter(1), fixtureIds.chapter(0)]);
    web.pages.set('/art-0.png', (response) => {
      test.untick(0);
      response.writeHead(200, { 'content-type': 'image/png' }).end(art(0));
    });
    await work();
    expect(web.requests.filter((path) => path.startsWith('/search'))).toHaveLength(1);
    expect(services.engine.calls).toEqual([]);
    await work();
    expect(web.requests.filter((path) => path.startsWith('/search'))).toHaveLength(1);

    services.jobs.added.length = 0;
    applyOps(services, ownerId, [
      {
        opId: newId(),
        type: 'read.tick',
        payload: { bookId: fixtureIds.book, chapterIds: [fixtureIds.chapter(0)] },
        at: now(),
      },
    ]);
    expect(services.jobs.added).toMatchObject([{ kind: 'recap_pictures', targetId: recapId }]);
  });

  it('leaves out a wish whose words come from an unticked chapter', async () => {
    offer(1);
    const test = setUp({ read: allOrds(6) });
    const { wish, work, read } = withWish(test, null);
    test.db
      .prepare('UPDATE recaps SET wishes = ? WHERE id = ?')
      .run(JSON.stringify([{ ...wish, deps: [fixtureIds.chapter(5)] }]), read()?.id);
    test.untick(5);
    await work();
    // The cards of the recap may be searched, the words of the wish may not.
    expect(web.requests.filter((path) => path.includes('ledger'))).toEqual([]);
    expect(read()?.picturesState).toBe('done');
  });

  it('counts pictures that may be spoilers and shows none of them', async () => {
    offer(2);
    const test = setUp({ check: () => ({ verdict: 'doubtful' }) });
    const { work, read } = withWish(test, null);
    await work();
    expect(read()?.body?.doubtfulPictures).toBe(2);
    expect(read()?.body?.blocks.some((block) => block.type === 'picture')).toBe(false);
  });

  it('adds no picture that the recap did not ask for', async () => {
    offer(3);
    const test = setUp();
    const { work, read } = withWish(test, null);
    test.db.prepare("UPDATE recaps SET wishes = '[]' WHERE id = ?").run(read()?.id);
    await work();
    expect(read()?.body?.blocks.some((block) => block.type === 'picture')).toBe(false);
    expect(read()?.picturesState).toBe('done');
  });

  /** Gives the wish of the recap wider words and something to draw. */
  const widen = (test: ReturnType<typeof setUp>, { wish, read }: ReturnType<typeof withWish>) => {
    const wider = { ...wish, otherSearches: ['harbour'], drawing: 'A girl reads a thick book at a desk.' };
    test.db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?').run(JSON.stringify([wider]), read()?.id);
  };

  it('goes on with wider words when the first find nothing, and draws nothing then', async () => {
    offer(1);
    const found = web.search.body;
    const test = setUp();
    const recap = withWish(test, null);
    widen(test, recap);
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const words = new URL(String(input)).searchParams.get('q');
      if (words) web.search.body = words.includes('harbour') ? found : { results: [] };
      return answer(input, init);
    });
    await recap.work();
    expect(recap.read()?.body?.blocks[1]).toMatchObject({ type: 'picture', caption: recap.wish.caption });
    expect(web.forms).toEqual([]);
  });

  it('waits for the quota of the next day with a drawing, and does not search again then', async () => {
    const test = setUp({ requestsPerDay: 0 });
    const recap = withWish(test, null);
    widen(test, recap);
    expect(await codeOf(recap.work())).toBe('picture_quota');
    expect(recap.read()?.picturesState).toBe('searching');
    const searches = () => web.requests.filter((path) => path.includes('ledger')).length;
    const before = searches();
    test.services.config.pictures.requestsPerDay = 20;
    await recap.work();
    expect(searches()).toBe(before);
    expect(recap.read()?.picturesState).toBe('done');
    expect(web.forms).toHaveLength(1);
  });

  it('asks the image service again after an hour, not on the next day', async () => {
    const working = web.image;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T00:04:00.000Z') });
    try {
      web.image = { status: 429, body: { success: false, errors: [{ code: 4006, message: 'used up' }] } };
      const test = setUp();
      const recap = withWish(test, null);
      widen(test, recap);
      const failure = await recap.work().catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: 'picture_quota', waitUntil: '2026-03-01T01:04:00.000Z' });
      const asked = web.forms.length;
      await recap.work().catch(() => undefined);
      expect(web.forms).toHaveLength(asked);
      // A refused request used nothing, and the reader sees why there is no picture.
      expect(pictureQuota(test.services, test.ownerId)).toMatchObject({
        used: 0,
        refusedUntil: '2026-03-01T01:04:00.000Z',
      });

      web.image = working;
      vi.setSystemTime(new Date('2026-03-01T01:04:01.000Z'));
      await recap.work();
      expect(recap.read()?.body?.blocks[1]).toMatchObject({ type: 'picture' });
      expect(pictureQuota(test.services, test.ownerId).used).toBeLessThan(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws a moment that nobody has painted, once and without names', async () => {
    const test = setUp();
    const recap = withWish(test, null);
    widen(test, recap);
    await recap.work();
    const [, block] = recap.read()?.body?.blocks ?? [];
    expect(block).toMatchObject({ type: 'picture', caption: recap.wish.caption });
    const image =
      block?.type === 'picture' && visibleRow(test.db, test.ownerId, 'image', block.imageId)?.data;
    expect(image).toMatchObject({ origin: 'ai' });
    expect(web.forms).toHaveLength(1);
    expect(String(web.forms[0]?.get('prompt'))).toContain('A girl reads a thick book at a desk.');
    await recap.work();
    expect(web.forms).toHaveLength(1);
  });

  it('tells the drawing program how people look, but nothing the reader has not met', async () => {
    const promptWith = async (text: string) => {
      const test = setUp({ brief: { chapters: ['ch-1'], text } });
      const recap = withWish(test, null);
      widen(test, recap);
      await recap.work();
      return String(web.forms.at(-1)?.get('prompt'));
    };
    const text = 'An old wooden room. A girl with red hair in a wool coat reads at a desk.';
    expect(await promptWith(text)).toContain(text);
    const unknown = await promptWith('An old wooden room. The girl waits for Quorvane.');
    expect(unknown).not.toContain('Quorvane');
    expect(unknown).toContain('A girl reads a thick book at a desk.');
  });

  it('tells the drawing program what a whole people wears, which no fact about a person repeats', () => {
    const { db, ownerId } = setUp();
    const custom = 'Women of the coast wear a grey veil.';
    const chapterId = fixtureIds.chapter(3);
    const [cardId, nameId, factId] = [newId(), newId(), newId()];
    const row = <T extends object>(table: string) => db.prepare(`SELECT * FROM ${table} LIMIT 1`).get() as T;
    const of = { card_id: cardId };
    insertRow(db, 'cards', { ...row('cards'), id: cardId, kind: 'group', hero_image_id: null });
    insertRow(db, 'card_names', { ...row('card_names'), ...of, id: nameId, name: 'Coastfolk', role: 'name' });
    const fact = { ...row('card_facts'), ...of, id: factId, chapter_id: chapterId, text: custom, visual: 1 };
    insertRow(db, 'card_facts', fact);
    setDeps(db, 'card_name', nameId, [chapterId]);
    setDeps(db, 'card_fact', factId, [chapterId]);
    const [bookId, chapterIds] = [fixtureIds.book, [fixtureIds.chapter(2)]];
    const scene: Subject = {
      ...{ bookId, chapterIds, cardId: null, kind: 'scene', name: 'A room' },
      ...{ query: 'room', nameDeps: chapterIds },
    };
    const told = (withCustoms: boolean) => knownFacts(db, ownerId, scene, { withCustoms }).text;
    expect(told(true)).toContain(custom);
    expect(told(false)).not.toContain(custom);
    db.prepare('DELETE FROM reads WHERE chapter_id = ?').run(chapterId);
    expect(told(true)).not.toContain(custom);
  });

  it('tells how a people looks when only the text about one of them says it', () => {
    const { db, ownerId } = setUp();
    const chapterId = fixtureIds.chapter(3);
    const row = <T extends object>(table: string) => db.prepare(`SELECT * FROM ${table} LIMIT 1`).get() as T;
    const addCard = (kind: string, name: string, text: string, visual: number) => {
      const [cardId, nameId, factId] = [newId(), newId(), newId()];
      const of = { card_id: cardId };
      insertRow(db, 'cards', { ...row('cards'), id: cardId, kind, hero_image_id: null });
      insertRow(db, 'card_names', { ...row('card_names'), ...of, id: nameId, name, role: 'name' });
      const fact = { ...row('card_facts'), ...of, id: factId, chapter_id: chapterId, text, visual };
      insertRow(db, 'card_facts', fact);
      setDeps(db, 'card_name', nameId, [chapterId]);
      setDeps(db, 'card_fact', factId, [chapterId]);
      return cardId;
    };
    const groupId = addCard('group', 'Coastfolk', 'They carry baskets to the market.', 0);
    addCard('character', 'Brannet', 'He is one of the Coastfolk and has blue skin.', 1);
    addCard('character', 'Ostrick', 'He has a green coat.', 1);
    const subject = subjectOf(db, ownerId, { type: 'card', cardId: groupId });
    const { text } = knownFacts(db, ownerId, subject);
    expect(text.match(/blue skin/g)).toHaveLength(1);
    expect(text).not.toContain('green coat');
  });

  it('puts a new drawing in the place of an old one, and keeps the old one when none comes out right', async () => {
    let fit = 5;
    const test = setUp({ check: () => ({ fit }) });
    const recap = withWish(test, null);
    widen(test, recap);
    await recap.work();
    const pictures = () => recap.read()?.body?.blocks.flatMap((b) => (b.type === 'picture' ? b.imageId : []));
    const [first] = pictures() ?? [];
    const makeOld = async () => {
      test.db
        .prepare("UPDATE recaps SET wishes = json_remove(wishes, '$[0].drawn') WHERE pictures_state = 'done'")
        .run();
      await resumePictureWork(test.services);
      expect(recap.read()?.picturesState).toBe('searching');
      expect(pictures()).toHaveLength(1);
    };

    fit = 2;
    await makeOld();
    await recap.work();
    expect(pictures()).toEqual([first]);
    expect(recap.read()?.picturesState).toBe('done');

    fit = 5;
    await makeOld();
    await recap.work();
    expect(pictures()).toHaveLength(1);
    expect(pictures()).not.toEqual([first]);
    await resumePictureWork(test.services);
    expect(recap.read()?.picturesState).toBe('done');
  });

  /** A service like Codex: it has limits of its own and draws people from their portraits. */
  const withPainter = (test: ReturnType<typeof setUp>) => {
    const orders: DrawingRequest[] = [];
    const account: PainterAccount = { state: 'ok', resetsAt: null, windows: [], checkedAt: null };
    const painter: Painter = {
      name: 'codex',
      title: 'Codex',
      drawsFromPortraits: true,
      account: () => account,
      refresh: async () => false,
      draw: async (order) => {
        orders.push(order);
        return { ok: true, data: Buffer.from(art(20 + orders.length)) };
      },
    };
    test.services.painter = painter;
    return { orders, account };
  };
  const drawnBy = (db: ReturnType<typeof setUp>['db'], imageId: Id | null | undefined) =>
    db.prepare('SELECT drawn_by FROM images WHERE id = ?').pluck().get(imageId);

  /** A recap with a moment that shows somebody with a card but without a picture. */
  const withPerson = (test: ReturnType<typeof setUp>) => {
    const { db, ownerId } = test;
    db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    const person = odile;
    const name = visibleRow(db, ownerId, 'card', person)?.data.name;
    const recap = withWish(test, null);
    const wish = { ...recap.wish, caption: `${name} reads a ledger`, drawing: 'A woman reads at a desk.' };
    db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?').run(JSON.stringify([wish]), recap.read()?.id);
    const card = () => visibleRow(db, ownerId, 'card', person)?.data;
    const scene = () => {
      const block = recap.read()?.body?.blocks.find((item) => item.type === 'picture');
      return block?.type === 'picture' ? visibleRow(db, ownerId, 'image', block.imageId)?.data : undefined;
    };
    return { recap, card, scene, name: name ?? '' };
  };
  /** The same with a drawing of Codex on the card. The server tries each face only once, so tests cannot wait for it. */
  const withPortrait = async () => {
    const test = setUp({ brief: BRIEF });
    withPainter(test);
    const { recap, scene, name } = withPerson(test);
    await recap.work();
    const imageId = scene()?.id as Id;
    test.db.prepare('UPDATE cards SET hero_image_id = ? WHERE id = ?').run(imageId, odile);
    return { test, imageId, name };
  };
  const BRIEF = { chapters: ['ch-1'], text: 'A stone room. A woman (reference 1) in a wool coat reads.' };

  it('gives somebody a portrait first, and then draws the moment from it', async () => {
    const test = setUp({ brief: BRIEF });
    const { orders } = withPainter(test);
    const { recap, card, scene, name } = withPerson(test);
    await recap.work();
    expect(orders).toHaveLength(2);
    const [portrait, moment] = orders;
    expect(portrait).toMatchObject({ width: 1024, height: 1024, references: [] });
    expect(portrait?.prompt).not.toContain('reference');
    expect(moment?.references).toHaveLength(1);
    expect(moment?.prompt).toContain('A woman (reference 1) in a wool coat');
    expect(moment?.prompt).not.toContain(name);
    expect(drawnBy(test.db, card()?.heroImageId)).toBe('codex');
    expect(drawnBy(test.db, scene()?.id)).toBe('codex');
    // The moment is hidden together with the face that it shows.
    const face = visibleRow(test.db, test.ownerId, 'image', card()?.heroImageId as Id)?.data;
    expect(scene()?.deps).toEqual(expect.arrayContaining(face?.deps ?? ['missing']));

    // A moment that does not name her gets her portrait too, because the recap of the chapter does.
    const other = withWish(test, null);
    expect(other.wish.caption).not.toContain('Odile');
    expect(JSON.stringify(other.read()?.body)).toContain('Odile');
    const wish = { ...other.wish, drawing: 'A woman reads at a desk.' };
    test.db
      .prepare('UPDATE recaps SET wishes = ? WHERE id = ?')
      .run(JSON.stringify([wish]), other.read()?.id);
    await other.work();
    expect(orders).toHaveLength(3);
    expect(orders[2]?.references).toHaveLength(1);
  });

  it('copies no face that the reader called wrong into a new scene', async () => {
    const { test, imageId, name } = await withPortrait();
    const { db, ownerId } = test;
    const target: PictureTarget = { type: 'card', cardId: odile };
    const subject = { ...subjectOf(db, ownerId, target), cardId: null, name: `${name} reads` };
    const faces = () => portraitsIn(db, ownerId, subject, 'codex').map((portrait) => portrait.imageId);
    const rate = (faults: PictureFault[]) =>
      saveRating(db, ownerId, { imageId, target, liked: false, faults, note: null });
    expect(faces()).toContain(imageId);
    rate(['place', 'style']);
    expect(faces()).toContain(imageId);
    rate(['person', 'place']);
    expect(faces()).not.toContain(imageId);
    rate([]);
    expect(faces()).not.toContain(imageId);
  });

  it('sends no portrait of somebody whom the text leaves out', async () => {
    const test = setUp({ brief: { chapters: ['ch-1'], text: 'A stone room with a ledger on a desk.' } });
    const { orders } = withPainter(test);
    await withPerson(test).recap.work();
    expect(orders.at(-1)).toMatchObject({ width: 1344, references: [] });
    expect(orders.at(-1)?.prompt).not.toContain('reference');
  });

  it('draws again what a service without portraits drew, once', async () => {
    const test = setUp({ brief: BRIEF, requestsPerDay: 40 });
    const { recap, card, scene } = withPerson(test);
    await recap.work();
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: card()?.id as Id });
    const before = [card()?.heroImageId, scene()?.id];
    expect(before.map((id) => drawnBy(test.db, id))).toEqual(['cloudflare', 'cloudflare']);
    await resumePictureWork(test.services);
    expect(recap.read()?.picturesState).toBe('done');

    const { orders } = withPainter(test);
    test.services.jobs.added.length = 0;
    await resumePictureWork(test.services);
    expect(test.services.jobs.added.map(({ targetId }) => targetId)).toEqual(
      expect.arrayContaining([card()?.id, recap.read()?.id]),
    );
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: card()?.id as Id });
    await recap.work();
    const after = [card()?.heroImageId, scene()?.id];
    expect(after.map((id) => drawnBy(test.db, id))).toEqual(['codex', 'codex']);
    expect(card()?.images.map(({ imageId }) => imageId)).not.toContain(before[0]);
    const drawn = orders.length;
    await resumePictureWork(test.services);
    await recap.work();
    expect(orders).toHaveLength(drawn);
  });

  it('orders the picture of a thing without the people around it', async () => {
    const orderFor = async (kind: string) => {
      const test = setUp({ brief: BRIEF });
      withPainter(test);
      const { card } = withPerson(test);
      const id = card()?.id as Id;
      test.db.prepare('UPDATE cards SET kind = ? WHERE id = ?').run(kind, id);
      await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: id });
      return test.services.engine.calls.find(({ task }) => task === 'drawing_brief')?.prompt;
    };
    expect(await orderFor('object')).toContain('Leave out every person');
    expect(await orderFor('character')).not.toContain('Leave out every person,');
  });

  it('tries a card once more whose drawings earlier rules refused', async () => {
    const test = setUp({ brief: BRIEF, requestsPerDay: 40, check: () => ({ fit: 2 }) });
    const { card } = withPerson(test);
    const id = card()?.id as Id;
    const { orders } = withPainter(test);
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: id });
    expect(orders).toHaveLength(2);
    expect(card()?.heroImageId).toBeNull();
    const isQueued = async () => {
      test.services.jobs.added.length = 0;
      await resumePictureWork(test.services);
      return test.services.jobs.added.some(({ targetId }) => targetId === id);
    };
    expect(await isQueued()).toBe(false);
    test.db.prepare('UPDATE picture_rounds SET undrawn = NULL').run();
    expect(await isQueued()).toBe(true);
    // What the check said is kept, to see which faults come again.
    const words = BRIEF.text.replace('(reference 1)', '');
    const kept = test.db.prepare('SELECT card_id, ordered, verdict, fit FROM refused_drawings').all();
    expect(kept).toEqual(Array(2).fill({ card_id: id, ordered: words, verdict: 'safe', fit: 2 }));

    // The same holds for a card that still shows the drawing of a poorer service.
    const old = await storeImage(test.services, test.ownerId, {
      bookId: fixtureIds.book,
      origin: 'ai',
      data: fixtureImage('cover'),
      alwaysVisible: false,
      doubtful: false,
      chapterId: null,
      deps: [fixtureIds.chapter(1)],
      description: null,
      artist: null,
      sourceName: null,
      sourceUrl: null,
    });
    test.db.prepare('UPDATE cards SET hero_image_id = ? WHERE id = ?').run(old, id);
    expect(await isQueued()).toBe(true);
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: id });
    expect(orders.length).toBeGreaterThan(2);
    expect(card()?.heroImageId).toBe(old);
    expect(await isQueued()).toBe(false);
  });

  it('leaves the last part of the limits of the account to the reader', async () => {
    const test = setUp({ brief: BRIEF });
    const { orders, account } = withPainter(test);
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    account.windows = [{ name: 'session', used: DRAWINGS_WAIT_FROM, resetsAt }];
    const { recap } = withPerson(test);
    await expect(recap.work()).rejects.toMatchObject({ code: 'picture_quota', waitUntil: resetsAt });
    expect(orders).toHaveLength(0);
    expect(pictureQuota(test.services, test.ownerId)).toMatchObject({ used: 0, painter: { name: 'Codex' } });

    // The owner can open the account further for them.
    test.services.config.ai.codex = { home: '', models: { main: '', light: '' }, drawsUntil: 0.97 };
    account.windows = [{ name: 'session', used: 0.96, resetsAt }];
    await recap.work();
    expect(orders).toHaveLength(1);
    expect(pictureQuota(test.services, test.ownerId).painter).toMatchObject({ drawsUntil: 0.97 });

    account.windows = [{ name: 'session', used: 0.99, resetsAt }];
    const quota = pictureQuota(test.services, test.ownerId);
    expect(quota).toMatchObject({ used: quota.limit, resetsAt });
  });

  describe('in place of one that the reader dislikes', () => {
    const complaint = { faults: ['clothes'], note: 'She wears a long grey coat' };
    const disliked = async (fits: number[], more: () => Partial<Check> = () => ({})) => {
      const test = setUp({
        brief: BRIEF,
        check: () => {
          const fit = fits.shift() ?? 5;
          return { fit, ...(fit < 3 && { mistake: 'the coat is red' }), ...more() };
        },
      });
      const { recap } = withPerson(test);
      await recap.work();
      const block = recap.read()?.body?.blocks.find((item) => item.type === 'picture');
      if (block?.type !== 'picture') throw new Error('No picture in the recap');
      const target = { type: 'recap_block', recapId: recap.read()?.id ?? '', blockId: block.id } as const;
      const instead = { imageId: block.imageId, ...complaint };
      const ratingOf = () => visibleRow(test.db, test.ownerId, 'image', block.imageId)?.data.rating;
      const calls = (task: string) => test.services.engine.calls.filter((call) => call.task === task);
      return { test, recap, target, instead, ratingOf, calls, blockId: block.id };
    };

    it('draws one, tells the order and the check why, and leaves the choice to the reader', async () => {
      const { test, recap, target, instead, ratingOf, calls, blockId } = await disliked([]);
      const drawn = web.forms.length;
      const { id } = await test.start('generate', target, { instead });
      expect(ratingOf()).toEqual({ liked: false, ...complaint, redraw: 'drawing' });
      await test.run(runGenerateJob, { targetId: id });
      expect(web.forms).toHaveLength(drawn + 1);
      for (const task of ['drawing_brief', 'picture_check']) {
        expect(calls(task).at(-1)?.prompt).toMatch(/<complaint>.*clothes.*long grey coat<\/complaint>/);
        expect(calls(task)[0]?.prompt).not.toContain('<complaint>');
      }
      const request = await test.get(id);
      expect(request).toMatchObject({ state: 'done', insteadOf: instead.imageId });
      expect(request.candidates).toHaveLength(1);
      expect(ratingOf()?.redraw).toBe('ready');
      const shown = () => {
        const block = recap.read()?.body?.blocks.find((item) => item.id === blockId);
        return block?.type === 'picture' ? block.imageId : null;
      };
      expect(shown()).toBe(instead.imageId);

      const chosen = await imageIn(
        await test.post(`/api/pictures/candidates/${request.candidates[0]?.id}/choose`, { as: 'hero' }),
      );
      expect(shown()).toBe(chosen.id);
      // What the reader said stays, so that mistakes that come again can be found.
      expect(ratingOf()).toEqual({ liked: false, ...complaint, redraw: null });
    });

    it('offers both tries when the first has the same fault, the better one first', async () => {
      const { test, target, instead, calls } = await disliked([5, 2, 5]);
      const request = await test.generate(target, { instead });
      expect(request.candidates).toHaveLength(2);
      expect(calls('drawing_brief').at(-1)?.prompt).toContain('<refusal>the coat is red');
    });

    it('orders and checks the moment that the recap wants, not what the disliked picture shows', async () => {
      const { test, target, instead, calls } = await disliked([]);
      const row = test.db.prepare('SELECT id, body FROM recaps WHERE id = ?').get(target.recapId) as {
        id: Id;
        body: string;
      };
      const body = JSON.parse(row.body) as RecapBody;
      const blocks = body.blocks.map((block) =>
        block.type === 'picture' ? { ...block, caption: 'A dog on a hill' } : block,
      );
      test.db
        .prepare('UPDATE recaps SET body = ? WHERE id = ?')
        .run(JSON.stringify({ ...body, blocks }), row.id);
      await test.generate(target, { instead });
      for (const task of ['drawing_brief', 'picture_check']) {
        expect(calls(task).at(-1)?.prompt).toContain('reads a ledger');
        expect(calls(task).at(-1)?.prompt).not.toContain('A dog on a hill');
      }
    });

    it('hides a picture that may tell something new, also when it shows somebody else', async () => {
      let seen: Partial<Check> = {};
      const { test, target, instead } = await disliked([], () => seen);
      const hidden = async () =>
        (await test.generate(target, { instead })).candidates.map((item) => item.blurOnly);
      seen = { shows: 'somebody_else', verdict: 'spoiler', doubt: 'a glowing hand' };
      expect(await hidden()).toEqual([true, true]);
      seen = { shows: 'somebody_else', verdict: 'unrelated', mistake: 'it is a man' };
      expect(await hidden()).toEqual([false, false]);
    });

    it('orders with other words after a refusal without a reason', async () => {
      let seen: Partial<Check> = {};
      const { test, target, instead, calls } = await disliked([], () => seen);
      await test.generate(target, { instead });
      const before = calls('drawing_brief').length;
      seen = { verdict: 'unrelated' };
      await test.generate(target, { instead });
      expect(calls('drawing_brief')).toHaveLength(before + 2);
      expect(calls('drawing_brief').at(-1)?.prompt).toContain('<refusal>');
    });

    it('keeps the first try when the second one breaks', async () => {
      const { test, target, instead } = await disliked([5, 2]);
      const { run } = test.services.engine;
      let orders = 0;
      test.services.engine.run = (request) => {
        if (request.task === 'drawing_brief' && ++orders === 2) throw new JobError('ai_temporary');
        return run.call(test.services.engine, request) as ReturnType<typeof run<never>>;
      };
      expect(await test.generate(target, { instead })).toMatchObject({ state: 'done', error: null });
      expect(orders).toBe(2);
    });

    it('takes over a request that has not begun, and keeps the words of every round', async () => {
      const { test, target, instead, calls } = await disliked([]);
      const { id } = await test.start('generate', target);
      await test.start('generate', target, { instead });
      await test.run(runGenerateJob, { targetId: id });
      expect(calls('drawing_brief').at(-1)?.prompt).toContain('long grey coat');
      expect((await test.get(id)).insteadOf).toBe(instead.imageId);
      await test.generate(target, { instead: { ...instead, note: 'And she sits' } });
      const said = test.db.prepare('SELECT complaint FROM picture_requests ORDER BY id').pluck().all();
      expect(said.map((words) => JSON.parse(String(words)).note)).toEqual([instead.note, 'And she sits']);
    });

    it('leaves the card its new picture, so that it can still fall back to an early one', async () => {
      const { test, imageId } = await withPortrait();
      const target = { type: 'card', cardId: odile } as const;
      const { candidates } = await test.generate(target, {
        instead: { ...complaint, imageId },
      });
      const chosen = await imageIn(
        await test.post(`/api/pictures/candidates/${candidates[0]?.id}/choose`, { as: 'hero' }),
      );
      expect(test.db.prepare('SELECT hero_image_id FROM cards WHERE id = ?').pluck().get(odile)).toBe(
        chosen.id,
      );
    });

    it('draws nothing when the reader has kept the picture in the meantime', async () => {
      const { test, target, instead } = await disliked([]);
      const drawn = web.forms.length;
      const { id } = await test.start('generate', target, { instead });
      test.db.prepare('DELETE FROM picture_ratings').run();
      await test.run(runGenerateJob, { targetId: id });
      expect(web.forms).toHaveLength(drawn);
      expect(await test.get(id)).toMatchObject({ state: 'done', candidates: [] });
    });
  });

  it('judges old fan art again, and takes away only what is poor twice', async () => {
    offer(1);
    let fits: number[] = [];
    const test = setUp({ check: () => ({ fit: fits.shift() ?? 5 }) });
    const recap = withWish(test, null);
    await recap.work();
    const pictures = () => recap.read()?.body?.blocks.flatMap((b) => (b.type === 'picture' ? b.imageId : []));
    const first = pictures();
    expect(first).toHaveLength(1);
    const again = async (next: number[]) => {
      test.db.prepare("UPDATE recaps SET wishes = json_remove(wishes, '$[0].judged')").run();
      fits = next;
      await resumePictureWork(test.services);
      expect(recap.read()?.picturesState).toBe('searching');
      await recap.work();
      expect(recap.read()?.picturesState).toBe('done');
    };
    await again([2, 3]);
    expect(pictures()).toEqual(first);
    // The search finds it again and likes it, but it does not come back.
    await again([2, 2]);
    expect(pictures()).toEqual([]);
  });

  it('draws again when the drawing has a mistake, and shows none after two', async () => {
    let fits = [2, 5];
    const test = setUp({
      check: () => {
        const fit = fits.shift() ?? 2;
        return fit < 3 ? { fit, mistake: 'a dog in armour' } : { fit };
      },
    });
    const recap = withWish(test, null);
    widen(test, recap);
    await recap.work();
    expect(web.forms).toHaveLength(2);
    expect(recap.read()?.body?.blocks[1]).toMatchObject({ type: 'picture' });
    const checks = test.services.engine.calls.filter((call) => call.task === 'picture_check');
    expect(checks.every(({ prompt }) => prompt.includes('drawn by a program'))).toBe(true);
    expect(checks.every(({ prompt }) => prompt.includes('<ordered>'))).toBe(true);
    // The next try knows what was wrong with the first.
    const briefs = test.services.engine.calls.filter((call) => call.task === 'drawing_brief');
    expect(briefs.map(({ prompt }) => prompt.includes('<refusal>a dog in armour'))).toEqual([false, true]);
    // The four pictures of one request are used up before the next one is counted.
    expect(pictureQuota(test.services, test.ownerId).used).toBe(1);

    fits = [];
    const other = withWish(test, null);
    widen(test, other);
    await other.work();
    expect(web.forms).toHaveLength(4);
    expect(other.read()?.body?.blocks.some((block) => block.type === 'picture')).toBe(false);
  });

  it('takes no portrait and no poor picture for a moment', async () => {
    offer(2);
    const test = setUp({ check: (key) => (key === 'picture-1' ? { shows: 'unclear' } : { fit: 2 }) });
    const { work, read } = withWish(test, null);
    await work();
    expect(read()?.body?.blocks.some((block) => block.type === 'picture')).toBe(false);
    const systems = test.services.engine.calls.filter((call) => call.task === 'picture_check');
    expect(systems[0]?.system).toContain('only a portrait');
  });

  it('gives a card fan art, or draws it when there is none', async () => {
    const work = async (test: ReturnType<typeof setUp>) => {
      test.db.prepare('DELETE FROM card_images').run();
      test.db
        .prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL WHERE id = ?')
        .run(tessa);
      await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: tessa });
      const card = visibleRow(test.db, test.ownerId, 'card', tessa)?.data;
      return card?.heroImageId && visibleRow(test.db, test.ownerId, 'image', card.heroImageId)?.data;
    };
    offer(2);
    expect(await work(setUp())).toMatchObject({ origin: 'fanart' });
    expect(web.forms).toHaveLength(0);

    web.search.status = 503;
    const blocked = setUp();
    blocked.db.prepare('DELETE FROM picture_searches').run();
    await expect(work(blocked)).rejects.toMatchObject({
      code: 'search_blocked',
      waitUntil: expect.any(String),
    });

    web.search.status = 200;
    // A result that cannot be loaded is remembered like any other, so the words are sent only once.
    web.search.body = { results: [{ url: `${web.address}/gone`, img_src: `${web.address}/gone.png` }] };
    const drawn = setUp({ requestsPerDay: 40 });
    drawn.db.prepare('DELETE FROM picture_searches').run();
    expect(await work(drawn)).toMatchObject({ origin: 'ai', blurOnly: false });
    expect(web.forms).toHaveLength(1);
    // A small part may have no fact about looks, so the painter reads the summary too.
    const { summary } = visibleRow(drawn.db, drawn.ownerId, 'card', tessa)?.data ?? {};
    const brief = drawn.services.engine.calls.find(({ task }) => task === 'drawing_brief')?.prompt;
    expect(summary).toBeTruthy();
    expect(brief?.split('<drawing>')[1]).toContain(summary);
    expect(pictureQuota(drawn.services, drawn.ownerId).used).toBe(1);

    // One request pays for four pictures, and half of the requests belong to the reader.
    for (let n = 0; n < 3; n += 1) expect(await work(drawn)).toMatchObject({ origin: 'ai' });
    expect(pictureQuota(drawn.services, drawn.ownerId).used).toBe(1);
    drawn.services.config.pictures.requestsPerDay = 2;
    await expect(work(drawn)).rejects.toMatchObject({
      code: 'picture_quota',
      waitUntil: pictureQuota(drawn.services, drawn.ownerId).resetsAt,
    });
    expect(web.forms).toHaveLength(4);
  });

  it('asks one AI about fan art and the other about drawings', async () => {
    offer(2);
    // Nothing that the search finds is safe, so the card is drawn.
    const test = setUp({ check: () => ({ verdict: 'doubtful' }) });
    const drawer = setUp().services.engine;
    test.services.drawingEngine = drawer;
    test.db.prepare('DELETE FROM card_images').run();
    test.db
      .prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL WHERE id = ?')
      .run(tessa);
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: tessa });
    expect(web.forms).toHaveLength(1);
    const isAboutDrawing = ({ prompt }: { prompt: string }) => prompt.includes('drawn by a program');
    const judged = test.services.engine.calls;
    expect(new Set(judged.map(({ task }) => task))).toEqual(new Set(['picture_check']));
    expect(judged.some(isAboutDrawing)).toBe(false);
    expect(drawer.calls.map(({ task }) => task)).toEqual([
      'visual_facts',
      'world_facts',
      'drawing_brief',
      'picture_check',
    ]);
    expect(drawer.calls.slice(3).every(isAboutDrawing)).toBe(true);
  });

  it('searches a main character by the group that the reader knows them from', () => {
    const { db, ownerId } = setUp();
    const query = () => subjectOf(db, ownerId, card).otherQueries ?? [];
    expect(query().some((words) => words.includes('portrait'))).toBe(false);
    const group = db.prepare('SELECT * FROM cards WHERE id = ?').get(card.cardId) as Record<string, string>;
    const groupId = newId();
    insertRow(db, 'cards', { ...group, id: groupId, kind: 'group', hero_image_id: null });
    const name = newId();
    const known = db.prepare('SELECT * FROM card_names WHERE card_id = ? LIMIT 1').get(card.cardId) as object;
    insertRow(db, 'card_names', { ...known, id: name, card_id: groupId, name: 'Lamp Crew', role: 'name' });
    setDeps(db, 'card_name', name, [fixtureIds.chapter(0)]);
    const fact = db.prepare('SELECT * FROM card_facts WHERE card_id = ? LIMIT 1').get(card.cardId) as object;
    for (let n = 0; n < 10; n += 1) {
      const id = newId();
      insertRow(db, 'card_facts', { ...fact, id, text: 'She works in the Lamp Crew.' });
      setDeps(db, 'card_fact', id, [fixtureIds.chapter(0)]);
      const other = newId();
      insertRow(db, 'card_facts', { ...fact, id: other, card_id: groupId, text: 'They light lamps.' });
      setDeps(db, 'card_fact', other, [fixtureIds.chapter(0)]);
    }
    expect(query()[0]).toMatch(/Lamp Crew art$/);
    expect(query()[1]).toContain('portrait');
  });

  it('never gives two cards the same face, and draws the second one when there is no other', async () => {
    const work = async (count: number) => {
      offer(count);
      const test = setUp({ requestsPerDay: 40 });
      test.db.prepare('DELETE FROM picture_searches').run();
      test.db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
      web.requests.length = 0;
      const faces: (string | null | undefined)[] = [];
      for (const targetId of [odile, pim]) {
        await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId });
        const hero = visibleRow(test.db, test.ownerId, 'card', targetId)?.data.heroImageId;
        const image = hero && visibleRow(test.db, test.ownerId, 'image', hero)?.data;
        faces.push(image ? (image.sourceUrl ?? image.origin) : null);
      }
      return { faces, words: web.requests.filter((url) => url.startsWith('/search')).length };
    };
    // The second picture stays free, because the first card shows the first.
    expect(await work(2)).toEqual({
      faces: [`${web.address}/page-0`, `${web.address}/page-1`],
      words: 6,
    });
    // One picture for both: the second card finds no other, so it is drawn.
    expect(await work(1)).toEqual({ faces: [`${web.address}/page-0`, 'ai'], words: 6 });
  });

  /** Every card loses its picture, and the one of `cardId` is looked for again. */
  const illustrate = (test: ReturnType<typeof setUp>, cardId: Id) => {
    test.db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    return test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: cardId });
  };
  const heroOf = ({ db, ownerId }: ReturnType<typeof setUp>, cardId: Id) => {
    const id = visibleRow(db, ownerId, 'card', cardId)?.data.heroImageId;
    return id ? visibleRow(db, ownerId, 'image', id)?.data : undefined;
  };

  const useMode = ({ db }: ReturnType<typeof setUp>, mode: AiMode) =>
    db.prepare('UPDATE books SET ai_mode = ?').run(mode);

  it('leaves a card without fan art as it is in the cheapest mode, and draws only known ones in the next', async () => {
    const forms = async (mode: AiMode, facts: number) => {
      const test = setUp();
      useMode(test, mode);
      const { id, ...fact } = test.db.prepare('SELECT * FROM card_facts LIMIT 1').get() as { id: Id };
      test.db.prepare('DELETE FROM card_facts WHERE card_id = ?').run(pim);
      for (let n = 0; n < facts; n += 1) {
        const id = newId();
        insertRow(test.db, 'card_facts', { ...fact, id, card_id: pim, text: `He has ${n} lamps.` });
        setDeps(test.db, 'card_fact', id, [fixtureIds.chapter(0)]);
      }
      web.requests.length = 0;
      const before = web.forms.length;
      await illustrate(test, pim);
      const searches = web.requests.filter((url) => url.startsWith('/search')).length;
      return { drawings: web.forms.length - before, isSearched: searches > 0 };
    };
    expect(await forms('low', 3)).toEqual({ drawings: 0, isSearched: false });
    expect(await forms('low', 6)).toEqual({ drawings: 0, isSearched: true });
    expect(await forms('medium', 1)).toEqual({ drawings: 0, isSearched: false });
    expect(await forms('medium', 3)).toEqual({ drawings: 0, isSearched: true });
    expect(await forms('medium', 6)).toEqual({ drawings: 1, isSearched: true });
    expect(await forms('high', 1)).toEqual({ drawings: 1, isSearched: true });
  });

  it('searches only the first two wishes of a recap in the cheapest mode', async () => {
    const searched = async (mode: AiMode) => {
      const test = setUp({ requestsPerDay: 0 });
      useMode(test, mode);
      const { wish, work, read } = withWish(test, null);
      const wishes = [1, 2, 3].map((n) => ({ ...wish, blockId: newId(), search: `ledger number${n}` }));
      test.db
        .prepare('UPDATE recaps SET wishes = ? WHERE id = ?')
        .run(JSON.stringify(wishes), read()?.id as Id);
      web.requests.length = 0;
      await work().catch(() => undefined);
      return [1, 2, 3].filter((n) => web.requests.some((url) => url.includes(`number${n}`)));
    };
    expect(await searched('low')).toEqual([1, 2]);
    expect(await searched('high')).toEqual([1, 2, 3]);
  });

  it('keeps what the first searches found when a later one is blocked', async () => {
    offer(1);
    const test = setUp();
    const { wish, work, read } = withWish(test, null);
    const second = { ...wish, blockId: newId(), search: 'girl harbour' };
    test.db
      .prepare('UPDATE recaps SET wishes = ? WHERE id = ?')
      .run(JSON.stringify([wish, second]), read()?.id as Id);
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      if (String(input).includes('harbour')) web.search.status = 503;
      return answer(input, init);
    });
    expect(await codeOf(work())).toBe('search_blocked');
    const pictures = () => read()?.body?.blocks.filter(({ type }) => type === 'picture');
    expect(pictures()).toHaveLength(1);
    expect(read()?.picturesState).toBe('searching');
    const checks = () => test.services.engine.calls.filter(({ task }) => task === 'picture_check').length;
    const paid = checks();
    await codeOf(work());
    expect(checks()).toBe(paid);
  });

  it('reads the looks of somebody in the text once, until other chapters tell of them', async () => {
    const test = setUp({ facts: { facts: [], unknown: [] } });
    const subject = subjectOf(test.db, test.ownerId, { type: 'card', cardId: tessa });
    const run = { ownerId: test.ownerId, signal: new AbortController().signal };
    const asked = () => test.services.engine.calls.filter(({ task }) => task === 'visual_facts').length;
    await looksInText(test.services, run, subject);
    await looksInText(test.services, run, subject);
    expect(asked()).toBe(1);
    await looksInText(test.services, run, { ...subject, chapterIds: subject.chapterIds.slice(1) });
    expect(asked()).toBe(2);
  });

  it('lets the small model look at everything, and the main one only at the best three', async () => {
    offer(6);
    const test = setUp({ check: (_key, _prompt, art) => ({ fit: art === 5 ? 2 : 4 }) });
    await illustrate(test, odile);
    const calls = test.services.engine.calls.filter(({ task }) => task === 'picture_check');
    expect(calls.map(({ tier, images }) => [tier, images?.length])).toEqual([
      ['light', 6],
      ['main', 3],
    ]);
  });

  it('takes nothing that only the small model finds safe', async () => {
    offer(1);
    let calls = 0;
    const test = setUp({
      requestsPerDay: 40,
      check: (_key, _prompt, art) => {
        if (art === null) return {};
        calls += 1;
        return calls === 2 ? { verdict: 'spoiler' } : {};
      },
    });
    await illustrate(test, odile);
    expect(calls).toBe(2);
    expect(heroOf(test, odile)?.origin).toBe('ai');
  });

  it('asks the AI nothing about results that do not name a minor character', async () => {
    offer(3);
    const body = web.search.body as { results: { title: string }[] };
    for (const result of body.results) result.title = 'A keeper of the light';
    const test = setUp({ requestsPerDay: 40 });
    await illustrate(test, odile);
    const calls = test.services.engine.calls.filter(({ task }) => task === 'picture_check');
    // Only the drawing is checked.
    expect(calls.map(({ prompt }) => prompt.includes('A keeper of the light'))).toEqual([false]);
  });

  it('judges a refused picture only once, and searches again when more is known', async () => {
    offer(2);
    let isFine = false;
    const test = setUp({
      requestsPerDay: 40,
      check: (_key, _prompt, art) => {
        if (art === 0) return { shows: 'somebody_else' };
        return art === 1 && !isFine ? { verdict: 'doubtful' } : {};
      },
    });
    const { db, ownerId, services } = test;
    const asked = async (work: () => Promise<void>) => {
      const before = services.engine.calls.length;
      await work();
      return services.engine.calls.slice(before).flatMap(({ prompt }) => prompt.match(/Study \d/g) ?? []);
    };
    expect(await asked(() => illustrate(test, pim))).toEqual(['Study 0', 'Study 1']);
    expect(heroOf(test, pim)?.origin).toBe('ai');
    expect(cardsWithoutPicture(db, ownerId, [pim])).toEqual([]);
    expect(await asked(() => illustrate(test, pim))).toEqual([]);

    // With four facts the drawing makes room. What shows somebody else stays refused.
    const fact = db.prepare('SELECT * FROM card_facts WHERE card_id = ? LIMIT 1').get(pim) as object;
    for (let n = 0; n < 4; n += 1) {
      const id = newId();
      insertRow(db, 'card_facts', { ...fact, id, text: `He carries lamp ${n}.` });
      setDeps(db, 'card_fact', id, [fixtureIds.chapter(0)]);
    }
    isFine = true;
    expect(cardsWithoutPicture(db, ownerId, [pim])).toEqual([pim]);
    const again = () => test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: pim });
    expect(await asked(again)).toEqual(['Study 1', 'Study 1']);
    expect(heroOf(test, pim)?.origin).toBe('fanart');
  });

  it('takes only pictures that surely show the character alone, and the best of them', async () => {
    const faceWith = async (judge: (art: number) => Partial<Check>) => {
      // A drawing has no title.
      const check = (_key: string, _prompt: string, art: number | null) => (art === null ? {} : judge(art));
      offer(3);
      const test = setUp({ requestsPerDay: 40, check });
      test.db.prepare('DELETE FROM card_images').run();
      test.db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
      await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: odile });
      const hero = visibleRow(test.db, test.ownerId, 'card', odile)?.data.heroImageId;
      const image = hero && visibleRow(test.db, test.ownerId, 'image', hero)?.data;
      return image && (image.sourceUrl ?? image.origin);
    };
    const best = [{ fit: 3 }, { fit: 5 }, { fit: 4 }];
    expect(await faceWith((art) => best[art] ?? {})).toBe(`${web.address}/page-1`);
    const wrong: Partial<Check>[] = [
      { shows: 'somebody_else' },
      { shows: 'subject_with_others' },
      { fit: 2 },
    ];
    expect(await faceWith((art) => wrong[art] ?? {})).toBe('ai');
  });

  it('judges the fan art of earlier versions again, and replaces what is wrong', async () => {
    offer(2);
    let isNew = false;
    const test = setUp({
      requestsPerDay: 40,
      check: (key) => (isNew && key === 'picture-1' ? { shows: 'somebody_else' } : {}),
    });
    const { db, ownerId, services } = test;
    db.prepare('DELETE FROM card_images').run();
    db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    const work = () => test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: odile });
    const cardNow = () => visibleRow(db, ownerId, 'card', odile)?.data;
    await work();
    const before = cardNow()?.heroImageId;
    expect(cardNow()?.images).toHaveLength(2);

    db.prepare('UPDATE card_images SET fit = NULL').run();
    // The description of the best one names somebody else, which needs no AI to see.
    db.prepare("UPDATE images SET description = 'Pim Venn on a rock' WHERE id = ?").run(before);
    isNew = true;
    services.jobs.added.length = 0;
    await resumePictureWork(services);
    // Two steps ask for the same job, which the queue takes once.
    const keys = services.jobs.added.flatMap((job) => (job.targetId === odile ? [job.dedupeKey] : []));
    expect(new Set(keys).size).toBe(1);
    expect(cardNow()?.images).toHaveLength(1);
    expect(cardNow()?.heroImageId).not.toBe(before);
    isNew = false;
    const searches = web.requests.length;
    await work();
    expect(cardNow()?.images).toHaveLength(1);
    expect(cardNow()?.heroImageId).toBe(cardNow()?.images[0]?.imageId);
    expect(cardNow()?.heroImageId).not.toBe(before);
    // The other picture was good enough, so nothing is searched.
    expect(web.requests).toHaveLength(searches);
    services.jobs.added.length = 0;
    await resumePictureWork(services);
    expect(services.jobs.added.filter((job) => job.targetId === odile)).toEqual([]);
  });

  it('takes a sheet with many views away from a card without asking the AI', async () => {
    offer(2);
    const test = setUp({ requestsPerDay: 40 });
    const { db, ownerId, services } = test;
    db.prepare('DELETE FROM card_images').run();
    db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: odile });
    const cardNow = () => visibleRow(db, ownerId, 'card', odile)?.data;
    const sheet = cardNow()?.heroImageId;
    db.prepare("UPDATE images SET description = 'A character sheet titled Odile Venn' WHERE id = ?").run(
      sheet,
    );
    const like = (liked: boolean) =>
      saveRating(db, ownerId, {
        imageId: sheet ?? '',
        target: { type: 'card', cardId: odile },
        liked,
        faults: [],
        note: null,
      });
    // Whatever the rules say, a picture that the reader likes stays.
    like(true);
    await resumePictureWork(services);
    expect(cardNow()?.heroImageId).toBe(sheet);
    like(false);
    await resumePictureWork(services);
    expect(cardNow()?.images).toHaveLength(1);
    expect(cardNow()?.heroImageId).not.toBe(sheet);
  });

  it('looks past the first results when those may be spoilers', async () => {
    offer(12);
    let checked = 0;
    const check = () => {
      checked += 1;
      return checked <= 9 ? { verdict: 'doubtful' as const } : {};
    };
    const test = setUp({ check });
    test.db.prepare('DELETE FROM picture_searches').run();
    test.db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    await test.run(runRecapPicturesJob, { kind: 'recap_pictures', targetId: odile });
    const hero = visibleRow(test.db, test.ownerId, 'card', odile)?.data.heroImageId;
    expect(hero && visibleRow(test.db, test.ownerId, 'image', hero)?.data).toMatchObject({
      origin: 'fanart',
    });
    expect(web.forms).toHaveLength(0);
  });

  it('falls back to a stored picture of the place, and says what that one shows', async () => {
    offer(1);
    const test = setUp();
    const { candidates } = await test.search(card);
    await test.post(`/api/pictures/candidates/${candidates[0]?.id}/choose`, { as: 'hero' });
    web.search.body = { results: [] };
    const { work, read } = withWish(test, tessa);
    await work();
    expect(read()?.body?.blocks[1]).toMatchObject({ type: 'picture', caption: 'A girl on a rock' });
  });

  it('describes a picture that shows only something close to the moment', async () => {
    offer(1);
    const test = setUp({ check: () => ({ shows: 'subject_with_others', fit: 3 }) });
    const { work, read } = withWish(test, null);
    await work();
    expect(read()?.body?.blocks[1]).toMatchObject({ type: 'picture', caption: 'A girl on a rock' });
  });

  it('shortens a long description, so that the recap can be sent', async () => {
    offer(1);
    const description = `A girl ${'and a rock '.repeat(30)}`;
    const test = setUp({ check: () => ({ shows: 'subject_with_others', fit: 3, description }) });
    const { work, read } = withWish(test, null);
    await work();
    const block = read()?.body?.blocks[1];
    expect(block).toMatchObject({ type: 'picture', caption: expect.stringMatching(/^A girl and .*…$/) });
    expect(PictureBlock.safeParse(block).success).toBe(true);
  });

  it('finishes without a picture when the search stays blocked', async () => {
    web.search.status = 503;
    const { work, read } = withWish(setUp(), null);
    expect(await codeOf(work())).toBe('search_blocked');
    expect(read()?.picturesState).toBe('searching');
    await work({ attempt: 3 });
    expect(read()?.picturesState).toBe('done');
  });
});

describe('pictures of the book', () => {
  it('stores each one once, hidden until its chapter is ticked', async () => {
    const { services, db, ownerId, run, untick } = setUp();
    const file = await services.files.put(db, ownerId, buildTinyNovelEpub(), 'application/epub+zip');
    db.prepare('UPDATE books SET file_sha256 = ?').run(file.sha256);
    const stored = () =>
      db
        .prepare("SELECT id FROM images WHERE origin = 'book' AND chapter_id = ? AND created_at >= ?")
        .pluck()
        .all(fixtureIds.chapter(3), started) as Id[];
    const started = now();
    await run(runBookImagesJob, { kind: 'book_images' });
    await run(runBookImagesJob, { kind: 'book_images' });
    const [id, ...others] = stored();
    expect(others).toEqual([]);
    expect(visibleRow(db, ownerId, 'image', id as Id)?.data).toMatchObject({
      description: 'Sketch of a tall bird',
      chapterId: fixtureIds.chapter(3),
    });
    untick(3);
    expect(visibleRow(db, ownerId, 'image', id as Id)).toBeNull();
  });

  it('takes out the ornaments that stand above every chapter', async () => {
    const { services, db, ownerId } = setUp();
    const add = (ord: number, data: Uint8Array) =>
      storeImage(services, ownerId, {
        bookId: fixtureIds.book,
        origin: 'book',
        data,
        alwaysVisible: false,
        doubtful: false,
        chapterId: fixtureIds.chapter(ord),
        deps: [fixtureIds.chapter(ord)],
        description: null,
        artist: null,
        sourceName: null,
        sourceUrl: null,
      });
    const titles = [await add(1, art(1)), await add(2, art(1)), await add(3, art(1))];
    const drawing = await add(2, art(6));
    removeOrnaments(db);
    const isShown = (id: Id) => visibleRow(db, ownerId, 'image', id) !== null;
    expect(titles.filter(isShown)).toEqual([]);
    expect(isShown(drawing)).toBe(true);
  });
});
