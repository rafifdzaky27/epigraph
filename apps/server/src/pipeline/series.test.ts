import type { AiRecap, Id, RelationshipType } from '@epigraph/shared';
import { newId } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { setDeps } from '../db/visible';
import { insertRow } from '../db/visible-fixture';
import { createSeriesLibrary, type TestBook } from '../testing/series';
import { contextAsOf } from './context';
import { readScope } from './evidence';
import { runRecapJob } from './recap';

const AT = '2026-01-01T00:00:00.000Z';
const QUOTE = 'Corvin walked along the harbour wall';
const NOTHING: AiRecap = {
  summary: 'Corvin walks.',
  points: [
    {
      title: 'On the wall',
      text: 'Corvin walks along the wall.',
      quotes: [{ chapter: 'ch-0', quote: QUOTE }],
      mentions: [],
      visual: null,
    },
  ],
  explained: [],
  missed: [],
  scenes: [],
  cards: [],
  relationships: [],
  mysteries: [],
  proposedAnswers: [],
  suggestedQuestions: [],
};

/** Every recap answers what `output` holds at that moment. */
const setUp = () => {
  const output = { now: NOTHING };
  const library = createSeriesLibrary({
    engine: { answer: ({ task }) => (task === 'recap' ? output.now : undefined) },
  });
  const { services, ownerId, db, chapter, addCard, addFact } = library;
  const recap = (book: TestBook, number: number) =>
    runRecapJob(
      {
        id: newId(),
        ownerId,
        kind: 'recap',
        bookId: book.id,
        chapterId: chapter(book, number),
        targetId: null,
        attempt: 1,
        signal: new AbortController().signal,
      },
      services,
    );
  const addMystery = (seriesId: Id, question: string, from: Id): Id => {
    const id = newId();
    insertRow(db, 'mysteries', {
      id,
      owner_id: ownerId,
      series_id: seriesId,
      question,
      origin: 'ai',
      rev: 1,
      created_at: AT,
    });
    setDeps(db, 'mystery', id, [from]);
    return id;
  };
  const addPair = (seriesId: Id, from: Id): [Id, Id] =>
    ['Corvin', 'Odile'].map((name) => {
      const id = addCard({ seriesId }, name, from);
      addFact(id, from, `${name} is here`);
      return id;
    }) as [Id, Id];
  const addTie = (seriesId: Id, [from, to]: [Id, Id], type: RelationshipType, label: string, at: Id): Id => {
    const id = newId();
    insertRow(db, 'relationships', {
      id,
      owner_id: ownerId,
      series_id: seriesId,
      from_card_id: from,
      to_card_id: to,
      type,
      label,
      chapter_id: at,
      rev: 1,
      created_at: AT,
    });
    setDeps(db, 'relationship', id, [at]);
    return id;
  };
  return { ...library, output, recap, addMystery, addPair, addTie };
};

const answering = (chapterKeyOfQuote = 'ch-0'): AiRecap => ({
  ...NOTHING,
  proposedAnswers: [
    {
      mystery: 'Who rang the bell?',
      answer: 'Odile rang it.',
      quotes: [{ chapter: chapterKeyOfQuote, quote: QUOTE }],
    },
  ],
});

describe('an answer that book 3 gave already', () => {
  it('is stored again by a novella at 2.5, and shown once', async () => {
    const { addSeries, addBook, addMystery, chapter, tick, untick, output, recap, row, db } = setUp();
    const seriesId = addSeries();
    const [one, three, novella] = [addBook(seriesId, 1), addBook(seriesId, 3), addBook(seriesId, 2.5)];
    tick(one, 1);
    const mystery = addMystery(seriesId, 'Who rang the bell?', chapter(one, 1));
    output.now = answering();
    tick(three, 1);
    await recap(three, 1);
    expect(row('mystery', mystery)?.answers).toHaveLength(1);
    tick(novella, 1);
    await recap(novella, 1);
    expect(db.prepare('SELECT count(*) FROM mystery_answers').pluck().get()).toBe(2);
    expect(row('mystery', mystery)?.answers).toHaveLength(1);
    untick(three, 1);
    expect(row('mystery', mystery)?.answers).toMatchObject([
      { text: 'Odile rang it.', sources: [{ chapterId: chapter(novella, 1) }] },
    ]);
  });

  it('does not come back after the reader rejected it', async () => {
    const { addSeries, addBook, addMystery, chapter, tick, output, recap, row, db, ownerId } = setUp();
    const seriesId = addSeries();
    const [one, three, novella] = [addBook(seriesId, 1), addBook(seriesId, 3), addBook(seriesId, 2.5)];
    tick(one, 1);
    const mystery = addMystery(seriesId, 'Who rang the bell?', chapter(one, 1));
    output.now = answering();
    tick(three, 1);
    await recap(three, 1);
    db.prepare("UPDATE mystery_answers SET user_state = 'rejected' WHERE owner_id = ?").run(ownerId);
    tick(novella, 1);
    await recap(novella, 1);
    expect(row('mystery', mystery)?.answers).toEqual([]);
  });
});

describe('what the AI is told in a novella at 2.5', () => {
  it('is what books 1 and 2 told, with their own keys, and nothing of book 3', async () => {
    const { addSeries, addBook, addPair, addFact, chapter, tick, recap, services } = setUp();
    const seriesId = addSeries();
    const [one, two, three, novella] = [1, 2, 3, 2.5].map((place) => addBook(seriesId, place)) as [
      TestBook,
      TestBook,
      TestBook,
      TestBook,
    ];
    for (const book of [one, two, three, novella]) tick(book, 1);
    const [corvin] = addPair(seriesId, chapter(one, 1));
    addFact(corvin, chapter(two, 1), 'He owns a boat');
    addFact(corvin, chapter(three, 1), 'He sank the boat');
    await recap(novella, 1);
    const prompts = services.engine.calls.map(({ prompt }) => prompt).join('\n');
    expect(prompts).toContain('He owns a boat');
    expect(prompts).toContain('book-2-ch-0');
    expect(prompts).not.toContain('He sank the boat');
    expect(prompts).not.toContain('book-3-');
  });

  it('gives book 3 the key of the novella with its fraction, and accepts a quote from there', async () => {
    const { addSeries, addBook, addMystery, addPair, addFact, chapter, tick, output, recap, row, services } =
      setUp();
    const seriesId = addSeries();
    const [novella, three] = [addBook(seriesId, 2.5), addBook(seriesId, 3)];
    tick(novella, 1);
    tick(three, 1);
    const [corvin] = addPair(seriesId, chapter(novella, 1));
    addFact(corvin, chapter(novella, 1), 'He carries a lantern');
    const mystery = addMystery(seriesId, 'Who rang the bell?', chapter(novella, 1));
    output.now = answering('book-2.5-ch-0');
    await recap(three, 1);
    expect(services.engine.calls[0]?.prompt).toContain('book-2.5-ch-0');
    expect(row('mystery', mystery)?.answers[0]?.sources).toEqual([
      expect.objectContaining({ chapterId: chapter(novella, 1) }),
    ]);
  });
});

describe('a clue that the reader wrote', () => {
  it('hides its quote with the chapter, and stays without one', () => {
    const { addSeries, addBook, addMystery, chapter, tick, untick, row, db, ownerId } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
    tick(one, 1);
    tick(two, 1);
    const mystery = addMystery(seriesId, 'Who rang the bell?', chapter(one, 1));
    for (const [text, quote] of [
      ['Odile was near', QUOTE],
      ['I think of the sexton', null],
    ]) {
      insertRow(db, 'clues', {
        id: newId(),
        owner_id: ownerId,
        mystery_id: mystery,
        chapter_id: chapter(two, 1),
        text: text as string,
        quote: quote ?? null,
        origin: 'user',
        created_at: AT,
      });
    }
    const clues = () => row('mystery', mystery)?.clues.map(({ text, deps }) => [text, deps]);
    expect(clues()).toEqual([
      ['Odile was near', [chapter(two, 1)]],
      ['I think of the sexton', []],
    ]);
    untick(two, 1);
    expect(clues()).toEqual([['I think of the sexton', []]]);
  });
});

describe('knowledge as of a chapter', () => {
  it('counts skipped chapters of an earlier book as not read', () => {
    const { addSeries, addBook, addPair, addFact, chapter, tick, db, ownerId } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
    tick(one, 1, 5);
    tick(two, 1);
    const [corvin] = addPair(seriesId, chapter(one, 1));
    addFact(corvin, chapter(one, 3), 'He lied in chapter three');
    addFact(corvin, chapter(one, 5), 'He told the truth');
    const scope = readScope(db, ownerId, chapter(two, 1));
    if (!scope) throw new Error('not ticked');
    const context = contextAsOf(db, scope);
    expect(JSON.stringify(context.cards)).toContain('He told the truth');
    expect(JSON.stringify(context.cards)).not.toContain('He lied');
  });
});

describe('a tie that a later book changes', () => {
  it('is told anew although book 1 has more chapters', async () => {
    const { addSeries, addBook, addPair, addTie, chapter, tick, output, recap, db } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
    tick(one, 1, 5);
    tick(two, 1, 2);
    const pair = addPair(seriesId, chapter(one, 1));
    addTie(seriesId, pair, 'ally', 'friend of', chapter(one, 5));
    addTie(seriesId, pair, 'ally', 'sworn brother of', chapter(two, 1));
    // Without the place of the books, chapter 5 of book 1 would count as the latest word.
    output.now = {
      ...NOTHING,
      relationships: [{ from: 'Corvin', to: 'Odile', type: 'ally', label: 'sworn brother of', quote: QUOTE }],
    };
    await recap(two, 2);
    const stored = db.prepare('SELECT count(*) FROM relationships WHERE label = ?').pluck();
    expect(stored.get('sworn brother of')).toBe(1);
  });
});
