import type { AiAudit, AiStory, Id } from '@epigraph/shared';
import { newId } from '@epigraph/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { changeSeries } from '../books/series';
import { insertRow } from '../db/visible-fixture';
import { tickChapters, untickChapters } from '../ops/reads';
import { createSeriesLibrary, type TestBook } from '../testing/series';
import { runRecapJob } from './recap';
import { planStories, resumeStories } from './story-plan';

const AT = '2026-01-01T00:00:00.000Z';
const STORY: AiStory = {
  parts: [
    { title: 'Corvin finds the bell', text: 'Corvin walks to the harbour and finds the bell.' },
    { title: 'Odile leaves', text: 'Odile takes the ferry. Corvin stays.' },
    { title: 'How things stand', text: 'The bell is silent and Corvin waits.' },
  ],
  people: [{ name: 'Corvin', text: 'He waits at the harbour.' }],
};
/** A word that only the recap of this chapter has, so that a leak can be found. */
const marker = (place: number, number: number) => `marker${String(place).replace('.', 'x')}of${number}`;

const setUp = () => {
  const answers: { stories: AiStory[]; audits: AiAudit[]; whileWriting: () => void } = {
    stories: [],
    audits: [],
    whileWriting: () => {},
  };
  const library = createSeriesLibrary({
    engine: {
      answer: ({ task }) => {
        if (task === 'audit') return answers.audits.shift();
        if (task !== 'story') return undefined;
        answers.whileWriting();
        return answers.stories.shift() ?? STORY;
      },
    },
  });
  const { services, ownerId, db, chapter, addBook, addRecap, addCard, addFact, addSummary } = library;
  const seriesId = library.addSeries();
  const corvins = new Map<Id, Id>();
  /** Five chapters with a recap each, in which Corvin and Odile appear. Nothing is ticked. */
  const told = (place: number, series: Id = seriesId): TestBook => {
    const book = addBook(series, place);
    let corvin = corvins.get(series);
    if (!corvin) {
      corvin = addCard({ seriesId: series }, 'Corvin', chapter(book, 1));
      addFact(corvin, chapter(book, 1), 'Corvin is a lamplighter');
      corvins.set(series, corvin);
    }
    for (const number of [1, 2, 3, 4, 5]) {
      const text = `Corvin and Odile find the bell at the harbour. ${marker(place, number)}`;
      addRecap(book, number, text, [], [corvin]);
      addSummary(corvin, chapter(book, number), `Corvin is a lamplighter. summary${marker(place, number)}`);
    }
    return book;
  };
  const ids = (book: TestBook, numbers: number[]) => numbers.map((number) => chapter(book, number));
  const read = (book: TestBook, ...numbers: number[]) =>
    tickChapters(services, ownerId, ids(book, numbers), AT);
  const unread = (book: TestBook, ...numbers: number[]) =>
    untickChapters(services, ownerId, ids(book, numbers));
  const jobs = (book?: TestBook) =>
    services.jobs.added.filter(
      ({ targetId, bookId }) => targetId === bookId && (!book || bookId === book.id),
    );
  const run = (book: TestBook) =>
    runRecapJob(
      {
        id: newId(),
        ownerId,
        kind: 'recap',
        bookId: book.id,
        chapterId: null,
        targetId: book.id,
        attempt: 1,
        signal: new AbortController().signal,
      },
      services,
    );
  const story = (book: TestBook) => library.row('book', book.id)?.story ?? null;
  const prompts = () =>
    services.engine.calls.filter(({ task }) => task === 'story').map(({ prompt }) => prompt);
  return {
    ...library,
    answers,
    seriesId,
    told,
    read,
    unread,
    jobs,
    run,
    story,
    prompts,
    plan: () => planStories(services, ownerId),
    db,
  };
};

let s: ReturnType<typeof setUp>;
beforeEach(() => {
  s = setUp();
});
const ALL = [1, 2, 3, 4, 5];

describe('when a page is made', () => {
  it('makes none for a book without a later one', () => {
    const one = s.told(1);
    s.read(one, ...ALL);
    expect(s.story(one)).toBeNull();
    expect(s.jobs()).toEqual([]);
  });

  it('makes none for the last book, one without a series, and one of another series', () => {
    const other = s.addSeries('Salt Road');
    const [one, two, away] = [s.told(1), s.told(2), s.told(1, other)];
    const alone = s.addBook(null, null);
    s.addRecap(alone, 1, 'Corvin walks.');
    for (const book of [one, two, away, alone]) s.read(book, 1, 2, 3, 4, 5);
    expect([one, two, away, alone].map((book) => s.story(book) !== null)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(s.jobs().map(({ bookId }) => bookId)).toEqual(s.jobs(one).map(() => one.id));
  });

  it('shows the last recaps at once, and what the AI wrote as soon as it is there', async () => {
    const one = s.told(1);
    s.read(one, ...ALL);
    const two = s.told(2);
    s.plan();
    const first = s.story(one);
    expect(first).toMatchObject({ writtenBy: 'recaps', upTo: 'Chapter 5' });
    expect(first?.parts.map(({ title }) => title)).toEqual(['Chapter 3', 'Chapter 4', 'Chapter 5']);
    expect(first?.people).toEqual([
      { cardId: expect.any(String), text: expect.stringContaining('marker1of5') },
    ]);
    expect(s.jobs(one)).toHaveLength(1);

    const since = Math.max(...s.rows(two).map(({ rev }) => rev));
    await s.run(one);
    expect(s.story(one)).toMatchObject({
      writtenBy: 'ai',
      upTo: 'Chapter 5',
      parts: STORY.parts,
      people: [{ text: 'He waits at the harbour.' }],
    });
    expect(s.story(one)?.deps.toSorted()).toEqual(one.chapters.toSorted());
    // The device of somebody who has the second book open hears of it.
    expect(s.rows(two, since).map(({ type, id }) => [type, id])).toEqual([['book', one.id]]);
    expect(s.published.at(-1)?.type).toBe('sync');
  });

  it('is there after a start with books from before this step', () => {
    const [one] = [s.told(1), s.told(2)];
    s.tick(one, ...ALL);
    expect(s.story(one)).toBeNull();
    resumeStories(s.services);
    expect(s.story(one)?.writtenBy).toBe('recaps');
    expect(s.jobs(one)).toHaveLength(1);
  });

  it('waits for the recaps that are still being written', () => {
    const [one] = [s.told(1), s.told(2)];
    s.db.prepare("UPDATE chapters SET recap_state = 'queued' WHERE id = ?").run(s.chapter(one, 5));
    s.db.prepare('DELETE FROM recaps WHERE chapter_id = ?').run(s.chapter(one, 5));
    s.read(one, ...ALL);
    expect(s.jobs(one)).toEqual([]);
    expect(s.story(one)?.parts.map(({ title }) => title)).toEqual(['Chapter 2', 'Chapter 3', 'Chapter 4']);
  });

  it('writes one page while the earlier book is not finished, and the next one at its end', async () => {
    const [one, two] = [s.told(1), s.told(2)];
    s.read(one, 1, 2, 3, 4);
    expect(s.jobs(one)).toEqual([]);
    s.read(two, 1);
    expect(s.jobs(one)).toHaveLength(1);
    await s.run(one);
    expect(s.story(one)).toMatchObject({ writtenBy: 'ai', upTo: 'Chapter 4' });
    s.read(two, 2, 3);
    expect(s.jobs(one)).toHaveLength(1);
    s.read(one, 5);
    expect(s.jobs(one)).toHaveLength(2);
    await s.run(one);
    expect(s.story(one)?.upTo).toBe('Chapter 5');
    // The page that knew less is gone.
    expect(s.db.prepare("SELECT count(*) FROM book_stories WHERE written_by = 'ai'").pluck().get()).toBe(1);
  });

  it('leaves a very short read to the recaps', () => {
    const [one, two] = [s.told(1), s.told(2)];
    s.read(one, 1, 2, 3);
    s.read(two, 1);
    expect(s.story(one)?.parts).toHaveLength(3);
    expect(s.jobs(one)).toEqual([]);
  });

  it('does not repeat one that failed until there is more to tell', () => {
    const [one, two] = [s.told(1), s.told(2)];
    insertRow(s.db, 'jobs', {
      id: newId(),
      owner_id: s.ownerId,
      kind: 'recap',
      priority: 20,
      state: 'failed',
      book_id: one.id,
      target_id: one.id,
      dedupe_key: `story:${one.id}:4`,
      created_at: AT,
    });
    s.read(one, 1, 2, 3, 4);
    s.read(two, 1);
    expect(s.jobs(one)).toEqual([]);
    s.read(one, 5);
    expect(s.jobs(one)).toHaveLength(1);
  });

  it('costs nothing when the later book is gone or the page is there already', async () => {
    const [one, two] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    s.db.prepare('UPDATE books SET deleted_at = ? WHERE id = ?').run(AT, two.id);
    await s.run(one);
    expect(s.prompts()).toEqual([]);
    s.db.prepare('UPDATE books SET deleted_at = NULL WHERE id = ?').run(two.id);
    await s.run(one);
    await s.run(one);
    expect(s.prompts()).toHaveLength(1);
  });
});

describe('spoilers', () => {
  it('hides the page with any chapter it tells about, and brings it back without AI work', async () => {
    const [one] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    await s.run(one);
    const before = s.jobs(one).length;
    for (const number of ALL) {
      s.unread(one, number);
      const shown = s.story(one);
      expect(shown?.writtenBy).toBe('recaps');
      expect(JSON.stringify(shown)).not.toContain(marker(1, number));
      expect(shown?.deps).not.toContain(s.chapter(one, number));
      s.read(one, number);
      expect(s.story(one)).toMatchObject({ writtenBy: 'ai', parts: STORY.parts });
    }
    expect(s.jobs(one)).toHaveLength(before);
    s.unread(one, ...ALL);
    expect(s.story(one)).toBeNull();
  });

  it('writes nothing new while the reader reads the first book again', async () => {
    const [one, two] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    s.read(two, 1);
    await s.run(one);
    const before = s.jobs(one).length;
    s.unread(one, ...ALL);
    for (const number of [1, 2, 3, 4]) s.read(one, number);
    expect(s.jobs(one)).toHaveLength(before);
    expect(s.story(one)?.parts.at(-1)?.title).toBe('Chapter 4');
    s.read(one, 5);
    expect(s.story(one)?.writtenBy).toBe('ai');
  });

  it('tells nothing that a later book says about the same people, also in a book between two others', async () => {
    const [one, three, novella] = [s.told(1), s.told(3), s.told(2.5)];
    for (const book of [three, one, novella]) s.read(book, ...ALL);
    await s.run(one);
    await s.run(novella);
    const [first, second] = s.prompts();
    expect(first).toContain(marker(1, 5));
    expect(first).not.toMatch(/marker(2x5|3)of/);
    expect(second).toContain(marker(2.5, 5));
    expect(second).not.toContain('marker3of');
    // The recaps of book 1 have a page of their own.
    expect(second).not.toContain(marker(1, 5));
    expect(s.story(three)).toBeNull();
    expect(JSON.stringify([s.story(one), s.story(novella)])).not.toContain('marker3of');
  });

  it('leaves out a recap that the spoiler check holds back, also when the reader opened it', async () => {
    const [one] = [s.told(1), s.told(2)];
    s.db
      .prepare('UPDATE recaps SET held = 1, user_revealed_at = ? WHERE chapter_id = ?')
      .run(AT, s.chapter(one, 5));
    s.db.prepare('DELETE FROM card_summaries WHERE text LIKE ?').run(`%${marker(1, 5)}%`);
    s.read(one, ...ALL);
    expect(JSON.stringify(s.story(one))).not.toContain(marker(1, 5));
    await s.run(one);
    expect(s.prompts()[0]).not.toContain(marker(1, 5));
    expect(s.jobs(one)).toHaveLength(1);
  });

  it('keeps guesses of the reader out of the notes', async () => {
    const [one] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    s.db.prepare("UPDATE cards SET user_name = 'The Traitor'").run();
    await s.run(one);
    expect(s.prompts()[0]).not.toContain('Traitor');
    s.unread(one, 5);
    expect(JSON.stringify(s.story(one))).not.toContain('Traitor');
  });

  it('stores nothing when a chapter is unticked while the AI writes', async () => {
    const [one] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    s.answers.whileWriting = () => s.unread(one, 2);
    await expect(s.run(one)).rejects.toMatchObject({ code: 'ai_cancelled', retry: true });
    expect(s.story(one)?.writtenBy).toBe('recaps');
  });
});

describe('the check', () => {
  const flag = (...keys: string[]): AiAudit => ({
    items: keys.map((key) => ({ key, verdict: 'hint' as const })),
  });
  const ready = () => {
    const [one] = [s.told(1), s.told(2)];
    s.read(one, ...ALL);
    return one;
  };

  const BETTER = { title: 'Odile goes', text: 'Odile takes the ferry.' };

  it('writes again only what was refused, and checks only that', async () => {
    const one = ready();
    s.answers.audits = [flag('parts.1', 'people.0')];
    s.answers.stories = [STORY, { parts: [BETTER], people: [{ name: 'Corvin', text: 'He stands there.' }] }];
    await s.run(one);
    expect(s.prompts()).toHaveLength(2);
    expect(s.prompts()[1]).toContain('<refused>Odile leaves. Odile takes the ferry. Corvin stays.</refused>');
    expect(s.prompts()[1]).toContain('<passed>How things stand.');
    expect(s.story(one)?.parts).toEqual([STORY.parts[0], BETTER, STORY.parts[2]]);
    expect(s.story(one)?.people.map(({ text }) => text)).toEqual(['He stands there.']);
    const audits = s.services.engine.calls.filter(({ task }) => task === 'audit');
    expect(audits).toHaveLength(2);
    expect(audits[1]?.prompt).toContain('parts.1');
    expect(audits[1]?.prompt).not.toContain('parts.0');
  });

  it('leaves out what stays wrong, also when the second answer does not fit', async () => {
    const one = ready();
    s.answers.audits = [
      flag('parts.1', 'people.0'),
      flag('parts.1', 'people.0'),
      flag('parts.1', 'people.0'),
    ];
    s.answers.stories = [STORY, { parts: [BETTER, BETTER], people: [] }, { parts: [], people: [] }];
    await s.run(one);
    expect(s.prompts()).toHaveLength(3);
    expect(s.story(one)?.parts).toEqual([STORY.parts[0], STORY.parts[2]]);
    expect(s.story(one)?.people).toEqual([]);
  });

  it('gives up when little is left, and keeps the page from the recaps', async () => {
    const one = ready();
    const bad = flag('parts.0', 'parts.1');
    s.answers.audits = [bad, bad, bad];
    await expect(s.run(one)).rejects.toMatchObject({ code: 'ai_bad_output' });
    expect(s.story(one)?.writtenBy).toBe('recaps');
  });

  it('refuses a name that the recaps do not have, and people without a card', async () => {
    const one = ready();
    const [first, ...others] = STORY.parts;
    const strange: AiStory = {
      parts: [{ title: 'A duel', text: 'He fights with Marisol.' }, ...(first ? [first] : []), ...others],
      people: [{ name: 'Odile', text: 'She is on the ferry.' }, ...STORY.people, ...STORY.people],
    };
    s.answers.stories = [strange, ...[1, 2].map(() => ({ parts: strange.parts.slice(0, 1), people: [] }))];
    await s.run(one);
    expect(s.prompts()[1]).toContain('Marisol');
    expect(JSON.stringify(s.story(one))).not.toContain('Marisol');
    expect(s.story(one)?.people).toHaveLength(1);
  });
});

describe('a book that moves', () => {
  it('gets its page when it is no longer the last one, and keeps what was written', async () => {
    const [one, two] = [s.told(1), s.told(2)];
    for (const book of [one, two]) s.read(book, ...ALL);
    await s.run(one);
    expect(s.story(two)).toBeNull();
    const move = (book: TestBook, number: number) =>
      changeSeries(s.services, s.ownerId, book.id, { kind: 'existing', seriesId: s.seriesId, number });
    move(one, 3);
    expect(s.story(two)?.writtenBy).toBe('recaps');
    expect(s.jobs(two)).toHaveLength(1);
    expect(s.story(one)?.writtenBy).toBe('ai');
  });
});
