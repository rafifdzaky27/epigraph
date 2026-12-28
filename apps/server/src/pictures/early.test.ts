import { type AiPictureCheck, type Id, newId, now, type RecapBody } from '@epigraph/shared';
import { fixtureImage } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiRequest } from '../ai/index';
import { temporaryFolder } from '../epub/test-epub';
import { createSeriesLibrary } from '../testing/series';
import { firstChapterOf, wantsEarlyPicture } from './early';
import { runRecapPicturesJob } from './jobs';
import { unprovenDrawings } from './looks';
import type { DrawingRequest } from './painter';
import { resumePictureWork } from './resume';
import { storeImage } from './store';
import { readChaptersOf } from './subject';

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

const range = (last: number) => Array.from({ length: last }, (_, index) => index + 1);

/** Book 1 is read to its end, and book 2 up to chapter 2. Pictures were found only then. */
const setUp = (verdict: Partial<AiPictureCheck['pictures'][number]> = {}) => {
  const judge = { verdict };
  /** What the text says about looks, and how well a drawing agrees with it. */
  const text = { facts: [] as { fact: string; chapter: string; quote: string }[], fit: 5 };
  const library = createSeriesLibrary({
    dataDir: temp.folder,
    engine: {
      answer: ({ task, prompt }: AiRequest<unknown>) => {
        if (task === 'drawing_brief') return { chapters: [], text: 'A man stands on a wall in a wool coat.' };
        if (task === 'visual_facts') return { facts: text.facts, unknown: [] };
        if (task !== 'picture_check') return undefined;
        const chapters = [...prompt.matchAll(/<chapter key="([^"]+)"/g)].map((match) => match[1] ?? '');
        const isDrawing = prompt.includes('were drawn by a program');
        return {
          pictures: [...prompt.matchAll(/<picture key="([^"]+)"/g)].map((match) => ({
            key: match[1] ?? '',
            shows: 'subject_alone' as const,
            mistake: null,
            fit: 5,
            doubt: null,
            verdict: 'safe' as const,
            description: 'A man on a wall',
            chapters: chapters.slice(0, 1),
            names: [],
            closeToReference: false,
            contrary: null,
            foreign: null,
            ...(isDrawing ? {} : judge.verdict),
            ...(!isDrawing && prompt.includes('<looks>') ? { fit: text.fit } : {}),
          })),
        };
      },
    },
  });
  const { services, db, ownerId, addSeries, addBook, addCard, addFact, addRecap, chapter, tick } = library;
  const orders: DrawingRequest[] = [];
  services.painter = {
    name: 'codex',
    title: 'Codex',
    drawsFromPortraits: true,
    account: () => ({ state: 'ok', resetsAt: null, windows: [], checkedAt: null }),
    refresh: async () => false,
    draw: async (order) => {
      orders.push(order);
      return { ok: true, data: Buffer.from(fixtureImage('bird')) };
    },
  };
  const seriesId = addSeries();
  const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
  tick(one, ...range(5));
  tick(two, 1, 2);
  const corvin = addCard({ seriesId }, 'Corvin', chapter(one, 2));
  addFact(corvin, chapter(one, 2), 'He has red hair', true);
  addFact(corvin, chapter(two, 2), 'A long scar runs over his cheek', true);

  const addPicture = (needs: Id[], origin: 'fanart' | 'ai' = 'fanart') =>
    storeImage(services, ownerId, {
      bookId: two.id,
      origin,
      data: fixtureImage('map'),
      alwaysVisible: false,
      doubtful: false,
      chapterId: null,
      deps: needs,
      description: 'Corvin after he got his scar',
      artist: null,
      sourceName: null,
      sourceUrl: origin === 'ai' ? null : 'https://art.example/corvin-on-the-wall',
      ...(origin === 'ai' && { drawnBy: 'codex' }),
    });
  const work = (targetId: Id, attempt = 1) =>
    runRecapPicturesJob(
      {
        id: newId(),
        ownerId,
        kind: 'recap_pictures',
        bookId: one.id,
        chapterId: chapter(one, 2),
        targetId,
        attempt,
        signal: new AbortController().signal,
      },
      services,
    );
  const depsOf = (id: Id) =>
    db.prepare("SELECT chapter_id FROM deps WHERE entity = 'image' AND entity_id = ?").pluck().all(id);
  /** A recap of chapter 2 in book 1 with a picture that was found for it. */
  const addRecapWith = (imageId: Id, drawing: string | null) => {
    const id = addRecap(one, 2, 'Corvin climbs the wall.', [
      { imageId, caption: 'Corvin after he got his scar' },
    ]);
    const body = JSON.parse(db.prepare('SELECT body FROM recaps WHERE id = ?').pluck().get(id) as string);
    const [text, picture] = (body as RecapBody).blocks;
    const wish = {
      blockId: picture?.id,
      afterBlockId: text?.id,
      subject: 'scene',
      cardId: null,
      caption: 'Somebody on the wall',
      search: 'wall',
      deps: [],
      searched: 2,
      found: imageId,
      judged: 1,
      ...(drawing && { drawing }),
    };
    db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?').run(JSON.stringify([wish]), id);
    return id;
  };
  return { ...library, judge, text, orders, one, two, corvin, addPicture, work, depsOf, addRecapWith };
};

describe('a card whose picture was found late', () => {
  it('begins in the chapter that names it first', () => {
    const { db, ownerId, corvin, one, chapter } = setUp();
    expect(firstChapterOf(db, ownerId, corvin)).toBe(chapter(one, 2));
  });

  it.each(['fanart', 'ai'] as const)(
    'shows the same %s from its first chapter on when that tells nothing new',
    async (origin) => {
      const test = setUp();
      const { db, ownerId, corvin, one, two, chapter, row, untick, giveImage, services, orders } = test;
      const picture = await test.addPicture([chapter(one, 2), chapter(two, 2)], origin);
      giveImage(corvin, picture, { isHero: true });
      expect(wantsEarlyPicture(db, ownerId, corvin)).toBe(true);
      await test.work(corvin);
      // Whoever judges it knows nothing of book 2.
      const prompts = services.engine.calls.map(({ prompt }) => prompt).join('\n');
      expect(prompts).toContain('red hair');
      expect(prompts).not.toContain('scar runs');
      expect(test.depsOf(picture)).toEqual([chapter(one, 2)]);
      untick(two, 1, 2);
      untick(one, 3, 4, 5);
      expect(row('card', corvin)?.heroImageId).toBe(picture);
      // The old words told of book 2.
      expect(row('image', picture)?.description).toBe('A man on a wall');
      expect(orders).toEqual([]);
    },
  );

  it('gets a drawing for the beginning when its picture tells of later chapters, and keeps that one', async () => {
    const test = setUp({ verdict: 'spoiler', doubt: 'a scar' });
    const { corvin, one, two, chapter, row, untick, giveImage, orders, services } = test;
    const picture = await test.addPicture([chapter(one, 2), chapter(two, 2)]);
    giveImage(corvin, picture, { isHero: true });
    await test.work(corvin);
    expect(orders).toHaveLength(1);
    expect(test.depsOf(picture)).toHaveLength(2);
    expect(row('card', corvin)?.heroImageId).toBe(picture);
    const asked = services.engine.calls.filter(({ task }) => task === 'drawing_brief');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.prompt).not.toContain('scar');
    untick(two, 1, 2);
    untick(one, 3, 4, 5);
    const early = row('card', corvin)?.heroImageId;
    expect(early).not.toBeNull();
    expect(early).not.toBe(picture);
    expect(row('image', early as Id)).toMatchObject({ origin: 'ai', deps: [chapter(one, 2)] });
  });

  it('is tried once, and again after it lost a picture', async () => {
    const test = setUp({ verdict: 'spoiler' });
    const { corvin, one, two, chapter, giveImage, services, orders } = test;
    services.painter = null;
    giveImage(corvin, await test.addPicture([chapter(one, 2), chapter(two, 2)]), { isHero: true });
    const queued = async () => {
      services.jobs.added.length = 0;
      await resumePictureWork(services);
      return services.jobs.added.filter(({ targetId }) => targetId === corvin).length;
    };
    expect(await queued()).toBe(1);
    await test.work(corvin);
    const calls = services.engine.calls.length;
    expect(await queued()).toBe(0);
    await test.work(corvin);
    expect(services.engine.calls).toHaveLength(calls);
    expect(orders).toEqual([]);
  });

  it('is left alone when the reader removed its picture', async () => {
    const test = setUp();
    const { db, ownerId, corvin, two, chapter, giveImage } = test;
    giveImage(corvin, await test.addPicture([chapter(two, 2)]), { isHero: true });
    db.prepare('UPDATE cards SET user_hero_removed = 1').run();
    expect(wantsEarlyPicture(db, ownerId, corvin)).toBe(false);
  });
});

describe('a drawing of a card that says little about looks', () => {
  const MARBLED = {
    fact: 'The subject has grey skin.',
    chapter: 'ch-1',
    quote: 'walked along the harbour wall',
  };
  const INVENTED = { ...MARBLED, fact: 'The subject has wings.', quote: 'with two wide wings' };
  const withDrawing = async (needs: 'first' | 'later' = 'first') => {
    const test = setUp();
    const { one, two, chapter, corvin, giveImage } = test;
    const deps = needs === 'first' ? [chapter(one, 2)] : [chapter(one, 2), chapter(two, 2)];
    const picture = await test.addPicture(deps, 'ai');
    giveImage(corvin, picture, { isHero: true });
    test.db
      .prepare('INSERT INTO picture_rounds (card_id, rounds, facts, searched_at) VALUES (?, 1, 2, ?)')
      .run(corvin, now());
    return { ...test, picture };
  };

  it('is ordered with what the text of the chapters says, and compared with it', async () => {
    const test = setUp();
    const { corvin, one, chapter, services, orders, row, db } = test;
    const keys = readChaptersOf(db, test.ownerId, one.id);
    const key = keys.find(({ id }) => id === chapter(one, 2))?.key ?? '';
    test.text.facts = [
      { ...MARBLED, chapter: key },
      { ...INVENTED, chapter: key },
    ];
    await test.work(corvin);
    expect(orders).toHaveLength(1);
    const [brief, check] = ['drawing_brief', 'picture_check'].map(
      (name) => services.engine.calls.find(({ task }) => task === name)?.prompt ?? '',
    );
    expect(brief).toContain('grey skin');
    expect(check).toContain('<looks>The subject has grey skin.</looks>');
    // Its quote stands in no chapter.
    expect(brief).not.toContain('wings');
    expect(row('card', corvin)?.heroImageId).not.toBeNull();
    // It was compared already.
    expect(unprovenDrawings(db, corvin)).toEqual([]);
  });

  it('is compared once with the text when it was made before, and stays when it agrees', async () => {
    const test = await withDrawing();
    const { corvin, one, chapter, services, orders, row, db } = test;
    const key = readChaptersOf(db, test.ownerId, one.id).find(({ id }) => id === chapter(one, 2))?.key ?? '';
    test.text.facts = [{ ...MARBLED, chapter: key }];
    const queued = async () => {
      services.jobs.added.length = 0;
      await resumePictureWork(services);
      return services.jobs.added.filter(({ targetId }) => targetId === corvin).length;
    };
    expect(await queued()).toBe(1);
    await test.work(corvin);
    expect(orders).toEqual([]);
    expect(row('card', corvin)?.heroImageId).toBe(test.picture);
    // A picture that can be seen from the first chapter on is judged by that chapter only.
    const prompts = services.engine.calls.map(({ prompt }) => prompt).join();
    expect(prompts).not.toContain('scar runs');
    expect(await queued()).toBe(0);
  });

  it('is drawn again when it contradicts the text, and keeps its place until then', async () => {
    const test = await withDrawing();
    const { corvin, one, chapter, orders, row, db, services } = test;
    const key = readChaptersOf(db, test.ownerId, one.id).find(({ id }) => id === chapter(one, 2))?.key ?? '';
    test.text.facts = [{ ...MARBLED, chapter: key }];
    test.text.fit = 1;
    const painter = services.painter as NonNullable<typeof services.painter>;
    const { draw } = painter;
    painter.draw = async () => ({ ok: false, reason: 'quota' });
    await expect(test.work(corvin)).rejects.toThrow();
    expect(row('card', corvin)?.heroImageId).toBe(test.picture);
    painter.draw = draw;
    await test.work(corvin);
    expect(orders).toHaveLength(1);
    const hero = row('card', corvin)?.heroImageId;
    expect(hero).not.toBeNull();
    expect(hero).not.toBe(test.picture);
    await test.work(corvin);
    expect(orders).toHaveLength(1);
  });
});

describe('a recap whose picture was found late', () => {
  it('shows it in its own chapter when that tells nothing new, with new words', async () => {
    const test = setUp();
    const { one, two, chapter, untick, row, db, services } = test;
    const picture = await test.addPicture([chapter(one, 2), chapter(two, 2)]);
    const recapId = test.addRecapWith(picture, null);
    await resumePictureWork(services);
    expect(row('recap', recapId)?.picturesState).toBe('searching');
    await test.work(recapId);
    expect(test.depsOf(picture)).toEqual([chapter(one, 2)]);
    untick(two, 1, 2);
    untick(one, 3, 4, 5);
    const shown = row('recap', recapId);
    expect(shown?.picturesState).toBe('done');
    expect(shown?.body?.blocks[1]).toMatchObject({ imageId: picture, caption: 'A man on a wall' });
    expect(db.prepare('SELECT body FROM recaps').pluck().all().join()).not.toContain('scar');
  });

  it('gets a drawing when the only picture tells of later chapters', async () => {
    const test = setUp({ verdict: 'doubtful', doubt: 'a scar' });
    const { one, two, chapter, untick, row, services, orders } = test;
    const picture = await test.addPicture([chapter(one, 2), chapter(two, 2)]);
    const recapId = test.addRecapWith(picture, 'A man climbs a wall.');
    await resumePictureWork(services);
    await test.work(recapId);
    expect(orders.length).toBeGreaterThan(0);
    untick(two, 1, 2);
    untick(one, 3, 4, 5);
    const block = row('recap', recapId)?.body?.blocks[1];
    expect(block).toMatchObject({ type: 'picture', caption: 'Somebody on the wall' });
    const imageId = block?.type === 'picture' ? block.imageId : null;
    expect(imageId).not.toBe(picture);
    expect(row('image', imageId as Id)?.origin).toBe('ai');
    // Nothing is left to do at the next start.
    await resumePictureWork(services);
    expect(row('recap', recapId)?.picturesState).toBe('done');
  });
});

describe('a word that stands for an idea', () => {
  it('gets a picture as well, ordered and judged as an idea', async () => {
    const test = setUp();
    const { db, corvin, row, services, orders } = test;
    db.prepare("UPDATE cards SET kind = 'term' WHERE id = ?").run(corvin);
    db.prepare('UPDATE card_facts SET visual = 0').run();
    services.jobs.added.length = 0;
    await resumePictureWork(services);
    expect(services.jobs.added.map(({ targetId }) => targetId)).toContain(corvin);
    await test.work(corvin);
    expect(orders).toHaveLength(1);
    expect(orders[0]?.prompt).toContain('fully dressed');
    expect(row('card', corvin)?.heroImageId).not.toBeNull();
    const [brief, check] = ['drawing_brief', 'picture_check'].map((name) =>
      services.engine.calls.find(({ task }) => task === name),
    );
    expect(brief?.prompt).toContain('the card of a word that the novel uses');
    expect(check?.prompt).toContain('A man stands on a wall in a wool coat.');
    expect(check?.prompt).toContain('FIT does not ask for a face here');
  });
});
