import type { AiPictureCheck, AiWorldFacts, Id } from '@epigraph/shared';
import { newId } from '@epigraph/shared';
import { fixtureImage } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiRequest } from '../ai/index';
import { temporaryFolder } from '../epub/test-epub';
import { createSeriesLibrary } from '../testing/series';
import { runRecapPicturesJob } from './jobs';
import type { DrawingRequest } from './painter';
import { storeImage } from './store';
import { type Subject, subjectOf } from './subject';
import { worldFor } from './world';

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

type Fact = AiWorldFacts['facts'][number];

const SHORE = 'The shore was black glass, and blue reeds grew from its cracks.';
const TOWN = 'In Harrow all houses were cut from one huge shell.';

/** One book with five chapters. Chapter 1 tells about the shore and chapter 4 about the town. */
const setUp = (read = [1, 2, 3, 4]) => {
  const answers: { facts: Fact[]; fits: number[]; foreign: (string | null)[]; usedKeys: string[] } = {
    facts: [
      {
        place: 'everywhere',
        fact: 'The shore is black glass.',
        chapter: '',
        quote: 'The shore was black glass',
      },
      {
        place: 'Harrow',
        fact: 'Houses are cut from a shell.',
        chapter: '',
        quote: 'cut from one huge shell',
      },
    ],
    fits: [],
    foreign: [],
    usedKeys: [],
  };
  const library = createSeriesLibrary({
    dataDir: temp.folder,
    engine: {
      answer: ({ task, prompt }: AiRequest<unknown>) => {
        if (task === 'world_facts') {
          const chapters = [...prompt.matchAll(/<chapter key="([^"]+)"[^>]*>\n([^<]*)/g)];
          return {
            facts: answers.facts.map((fact) => ({
              ...fact,
              chapter:
                chapters.find(([, , text]) => text?.includes(fact.quote))?.[1] ?? chapters[0]?.[1] ?? '',
            })),
          };
        }
        if (task === 'visual_facts') return { facts: [], unknown: [] };
        if (task === 'drawing_brief') return { chapters: answers.usedKeys, text: 'A man in a wool coat.' };
        if (task !== 'picture_check') return undefined;
        const chapters = [...prompt.matchAll(/<chapter key="([^"]+)"/g)].map((match) => match[1] ?? '');
        return {
          pictures: [...prompt.matchAll(/<picture key="([^"]+)"/g)].map(
            (match): AiPictureCheck['pictures'][number] => ({
              key: match[1] ?? '',
              shows: 'subject_alone',
              mistake: null,
              fit: answers.fits.shift() ?? 5,
              doubt: null,
              verdict: 'safe',
              description: 'A man',
              chapters: chapters.slice(0, 1),
              names: [],
              closeToReference: false,
              foreign: answers.foreign.shift() ?? null,
            }),
          ),
        };
      },
    },
  });
  const { services, db, ownerId } = library;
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
  const book = library.addBook(null, null, 'The Glass Shore');
  const write = db.prepare('UPDATE chapters SET text = ? WHERE id = ?');
  write.run(SHORE, library.chapter(book, 1));
  write.run(TOWN, library.chapter(book, 4));
  library.tick(book, ...read);
  const addMan = (chapter: number): Id => {
    const id = library.addCard({ seriesId: null, bookId: book.id }, 'Corvin', library.chapter(book, chapter));
    library.addFact(id, library.chapter(book, chapter), 'He has red hair', true);
    return id;
  };
  const run = { ownerId, signal: new AbortController().signal };
  const work = (targetId: Id) =>
    runRecapPicturesJob(
      { ...run, id: newId(), kind: 'recap_pictures', bookId: book.id, chapterId: null, targetId, attempt: 1 },
      services,
    );
  const subject = (cardId: Id): Subject => subjectOf(db, ownerId, { type: 'card', cardId });
  const calls = (task: string) => services.engine.calls.filter((call) => call.task === task);
  return { ...library, answers, orders, book, addMan, run, work, subject, calls };
};

describe('the world of a book', () => {
  it('is known before the very first picture of a new book is drawn', async () => {
    const test = setUp();
    await test.work(test.addMan(4));
    expect(test.orders.length).toBeGreaterThan(0);
    const tasks = test.services.engine.calls.map(({ task }) => task);
    expect(tasks.indexOf('world_facts')).toBeLessThan(tasks.indexOf('drawing_brief'));
    expect(test.calls('drawing_brief')[0]?.prompt).toContain('Harrow: Houses are cut from a shell.');
    expect(test.calls('picture_check')[0]?.prompt).toContain('The shore is black glass.');
  });

  it('is read once for each chapter, also when two pictures need it at the same time', async () => {
    const test = setUp([1, 2]);
    const cardId = test.addMan(2);
    const read = () => worldFor(test.services, test.run, test.subject(cardId), '');
    await Promise.all([read(), read()]);
    await read();
    expect(test.calls('world_facts')).toHaveLength(1);
    test.tick(test.book, 3, 4);
    test.addFact(cardId, test.chapter(test.book, 4), 'He came to the town');
    expect((await read()).map(({ place }) => place)).toEqual(['Harrow', 'everywhere']);
    const [, second] = test.calls('world_facts');
    expect(test.calls('world_facts')).toHaveLength(2);
    // The second time it only gets the new chapters, with what the first ones told.
    expect(second?.prompt).not.toContain(SHORE);
    expect(second?.prompt).toContain('everywhere: The shore is black glass.');
  });

  it('never uses a chapter after the last one of the subject, or one that is not read', async () => {
    const test = setUp();
    const cardId = test.addMan(2);
    const facts = await worldFor(test.services, test.run, test.subject(cardId), '');
    expect(facts.map(({ text }) => text)).toEqual(['The shore is black glass.']);
    const sent = test.calls('world_facts').map(({ prompt }) => prompt);
    expect(sent.join()).not.toContain(TOWN);
  });

  it('keeps only what stands in the text', async () => {
    const test = setUp();
    test.answers.facts = [
      { place: 'everywhere', fact: 'Snow falls all year.', chapter: '', quote: 'snow fell without an end' },
      {
        place: 'Velmora',
        fact: 'The shore is black glass.',
        chapter: '',
        quote: 'The shore was black glass',
      },
      { place: 'everywhere', fact: 'Reeds are blue.', chapter: '', quote: 'blue reeds grew from its cracks' },
    ];
    const facts = await worldFor(test.services, test.run, test.subject(test.addMan(4)), '');
    expect(facts.map(({ text }) => text)).toEqual(['Reeds are blue.']);
  });

  it('makes a picture need the chapters whose facts it shows', async () => {
    const test = setUp();
    const cardId = test.addMan(4);
    test.answers.usedKeys = ['ch-0'];
    await test.work(cardId);
    const image = test.row('card', cardId)?.heroImageId as Id;
    const deps = test.db.prepare("SELECT chapter_id FROM deps WHERE entity = 'image' AND entity_id = ?");
    expect(deps.pluck().all(image)).toContain(test.chapter(test.book, 1));
  });

  it('has only those drawings made again that show another world', async () => {
    const test = setUp();
    const cardId = test.addMan(4);
    const old = await storeImage(test.services, test.ownerId, {
      bookId: test.book.id,
      origin: 'ai',
      data: fixtureImage('map'),
      alwaysVisible: false,
      doubtful: false,
      chapterId: null,
      deps: [test.chapter(test.book, 4)],
      description: 'A man on a meadow',
      artist: null,
      sourceName: null,
      sourceUrl: null,
      drawnBy: 'codex',
    });
    test.giveImage(cardId, old, { isHero: true });
    await test.work(cardId);
    expect(test.orders).toHaveLength(0);
    expect(test.row('card', cardId)?.heroImageId).toBe(old);

    test.db.prepare('DELETE FROM checked_looks').run();
    test.answers.fits = [2];
    await test.work(cardId);
    expect(test.orders).toHaveLength(1);
    expect(test.row('card', cardId)?.heroImageId).not.toBe(old);
  });

  it('refuses a drawing with something from old Europe, and says so in the next order', async () => {
    const test = setUp();
    test.answers.foreign = ['A castle stands on the hill.'];
    const cardId = test.addMan(4);
    await test.work(cardId);
    expect(test.orders).toHaveLength(2);
    expect(test.calls('drawing_brief')[1]?.prompt).toContain('A castle stands on the hill.');
    expect(test.row('card', cardId)?.heroImageId).toBeTruthy();
  });

  it('brings what an earlier chapter told about the same place', async () => {
    const test = setUp();
    const { db, chapter, book } = test;
    db.prepare('UPDATE chapters SET text = ? WHERE id = ?').run(
      'Harrow lay in the rain. The shore was black glass.',
      chapter(book, 2),
    );
    test.answers.facts = [
      { place: 'Harrow', fact: 'It rains in Harrow.', chapter: '', quote: 'Harrow lay in the rain' },
      {
        place: 'Harrow',
        fact: 'Houses are cut from a shell.',
        chapter: '',
        quote: 'cut from one huge shell',
      },
    ];
    const facts = await worldFor(test.services, test.run, test.subject(test.addMan(4)), '');
    expect(facts.map(({ text }) => text)).toEqual(['Houses are cut from a shell.', 'It rains in Harrow.']);
  });
});
