import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  api,
  buildUrl,
  type Chapter,
  chapterHeading,
  chapterKey,
  chapterLabel,
  chaptersUpTo,
  completeMarks,
  findQuote,
  furthestRead,
  imageUrl,
  markText,
  newId,
  nextToRead,
  notRevealedSentence,
  now,
  Op,
  type OpInput,
  parseChapterKey,
  type RichText,
  resolveDiagram,
  scopeLabel,
  scopeSentence,
  seriesScopeLabel,
  skippedChapters,
  splitMarks,
  suggestTicks,
  wholeSentences,
} from '../src/index';

describe('findQuote', () => {
  const text =
    'He paused… “Don’t go,” she said—quietly—to the o\uFB03cer. The co\u00ADoperative caf\u00E9 was\u00A0shut.';

  it.each([
    ['curly quotes', '"Don\'t go," she said', '“Don’t go,” she said'.slice(1)],
    ['dashes', 'said - quietly - to', 'said—quietly—to'],
    ['ellipses', 'He paused... "Don\'t', 'He paused… “Don’t'],
    ['ligatures', 'to the officer', 'to the o\uFB03cer'],
    ['soft hyphens', 'The cooperative', 'The co\u00ADoperative'],
    ['accents', 'cafe was shut', 'caf\u00E9 was\u00A0shut'],
    ['line breaks', 'to the\n  officer', 'to the o\uFB03cer'],
  ])('ignores differences in %s', (_, quote, expected) => {
    expect(findQuote(text, quote)?.text).toBe(expected);
  });

  it('returns offsets into the original text', () => {
    const match = findQuote(text, 'she said');
    expect(match && text.slice(match.start, match.end)).toBe('she said');
  });

  it('rejects changed words, parts of words and empty quotes', () => {
    expect(findQuote(text, 'she whispered')).toBeNull();
    expect(findQuote(text, 'he said')).toBeNull();
    expect(findQuote(text, '“…”')).toBeNull();
    expect(findQuote('', 'she')).toBeNull();
  });

  it('finds every run of words of a text', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-zA-Zéüß’0-9]{0,6}[a-z]$/), { minLength: 1, maxLength: 20 }),
        fc.nat(),
        fc.nat(),
        (words, a, b) => {
          const from = a % words.length;
          const quote = words.slice(from, from + 1 + (b % (words.length - from))).join('  — ');
          expect(findQuote(words.join(' '), quote)).not.toBeNull();
        },
      ),
    );
  });
});

const make = (kind: Chapter['kind'], number: number | null, ord: number, read = false) => ({
  id: `id-${ord}`,
  kind,
  number,
  ord,
  read,
  title: null as string | null,
});
const book = (read: number[]) =>
  [
    make('prologue', null, 0),
    make('chapter', 1, 1),
    make('chapter', 2, 2),
    make('interlude', 1, 3),
    make('chapter', 3, 4),
    make('chapter', 4, 5),
  ].map((chapter) => ({ ...chapter, read: read.includes(chapter.ord) }));

describe('chapters', () => {
  it('labels chapters without their titles', () => {
    expect(book([]).map(chapterLabel)).toEqual([
      'Prologue',
      'Chapter 1',
      'Chapter 2',
      'Interlude 1',
      'Chapter 3',
      'Chapter 4',
    ]);
    expect(chapterHeading({ ...make('chapter', 7, 8), title: 'Fog' })).toBe('Chapter 7: Fog');
    expect(chapterHeading(make('chapter', 7, 8))).toBe('Chapter 7');
  });

  it('describes what was read', () => {
    expect(scopeLabel(book([]))).toBeNull();
    expect(scopeLabel(book([0]))).toBe('Prologue');
    expect(scopeLabel(book([0, 1, 2]))).toBe('Prologue to Chapter 2');
    expect(scopeSentence(scopeLabel(book([0, 1, 4])) as string)).toBe(
      'Answers use the 3 chapters you have ticked',
    );
    expect(furthestRead(book([0, 4]).reverse())?.ord).toBe(4);
    expect(nextToRead(book([0, 2]))?.ord).toBe(3);
    expect(nextToRead(book([]))?.ord).toBe(0);
    expect(nextToRead(book([5]))).toBeNull();
    expect(skippedChapters(book([0, 4])).map((chapter) => chapter.ord)).toEqual([1, 2, 3]);
    expect(notRevealedSentence('Chapter 46')).toBe('This has not been revealed as of Chapter 46.');
  });

  it('describes what was read of a series', () => {
    const of = (name: string, read: number[], isHere = false) => ({ name, isHere, chapters: book(read) });
    const all = [0, 1, 2, 3, 4, 5];
    expect(seriesScopeLabel([of('Book 1', []), of('Book 2', [], true)])).toBeNull();
    expect(seriesScopeLabel([of('Book 1', []), of('Book 2', [0, 1, 2], true)])).toBe('Prologue to Chapter 2');
    expect(seriesScopeLabel([of('Book 1', all), of('Book 2', [], true)])).toBe('Book 1');
    expect(seriesScopeLabel([of('Book 1', all, true), of('Book 2', [0, 1, 2])])).toBe(
      'Book 1 and Book 2 up to Chapter 2',
    );
    expect(seriesScopeLabel([of('Book 1', [0, 3]), of('Book 2', [0], true)])).toBe(
      '2 chapters of Book 1 and Book 2 up to Prologue',
    );
  });

  it('suggests only finished chapters for a reading position', () => {
    const ords = (read: number[], at: number) =>
      suggestTicks(book(read), { chapterId: `id-${at}` }).map((c) => c.ord);
    expect(ords([], 4)).toEqual([0, 1, 2, 3]);
    expect(ords([0, 2], 4)).toEqual([1, 3]);
    expect(ords([0, 1, 2, 3], 4)).toEqual([]);
    expect(ords([], 0)).toEqual([]);
    expect(ords([], 99)).toEqual([]);
  });

  it('ticks up to and including a chapter', () => {
    expect(chaptersUpTo(book([1]), 'id-3').map((chapter) => chapter.ord)).toEqual([0, 2, 3]);
  });

  it('reads back chapter keys', () => {
    expect(parseChapterKey(chapterKey(7))).toEqual({ ord: 7, book: null });
    expect(parseChapterKey(chapterKey(7, 2))).toEqual({ ord: 7, book: 2 });
    expect(parseChapterKey('chapter 7')).toBeNull();
  });
});

describe('marks', () => {
  it('marks the first whole mention of each target', () => {
    const seen = new Set<string>();
    const requests = [
      { phrase: 'Ann', target: 'card' as const, targetId: 'a' },
      { phrase: 'Ann Lee', target: 'card' as const, targetId: 'b' },
    ];
    const first = markText('Annabel met Ann Lee and Ann.', requests, seen);
    expect(splitMarks(first).map((part) => [part.text, part.mark?.targetId ?? null])).toEqual([
      ['Annabel met ', null],
      ['Ann Lee', 'b'],
      [' and ', null],
      ['Ann', 'a'],
      ['.', null],
    ]);
    expect(markText('Ann again', requests, seen).marks).toEqual([]);
  });

  it('adds the names that the AI left out, and only when they surely mean the card', () => {
    const cards = [
      {
        id: 'kal',
        name: 'Corvin Hale',
        aliases: ['Cor', 'Brightlord', 'Corvin the Ferryman'],
        kind: 'character',
      },
      { id: 'ann', name: 'Brother Ann', aliases: [], kind: 'character' },
      { id: 'house', name: 'House Venn', aliases: [], kind: 'group' },
      { id: 'pim', name: 'Pim Venn', aliases: [], kind: 'character' },
      { id: 'three', name: 'Hab, Reesh and Lio', aliases: [], kind: 'character' },
      { id: 'x', name: 'Mara Lind', aliases: [], kind: 'character' },
      { id: 'y', name: 'Mara Voss', aliases: [], kind: 'character' },
    ];
    const seen = new Set<string>();
    const linked = (text: string, marks: RichText['marks'] = []) =>
      splitMarks(completeMarks({ text, marks }, cards, seen)).flatMap(({ text: part, mark }) =>
        mark ? [`${part} ${mark.targetId}`] : [],
      );
    expect(linked('The Brightlord saw Cor, Ann and a Brother of House Venn. Venn called. Hab, too.')).toEqual(
      ['Cor kal', 'Ann ann', 'House Venn house'],
    );
    // Once in all texts together, and not when two people share the name.
    expect(linked('Corvin met Mara and Pim.')).toEqual(['Pim pim']);
    // A stored mark stays as it is.
    expect(linked('He saw Pim.', [{ start: 0, end: 2, target: 'card', targetId: 'kal' }])).toEqual([
      'He kal',
    ]);
  });
});

describe('resolveDiagram', () => {
  const quote = (ok: boolean) => [{ chapter: 'ch-0', quote: ok ? 'yes' : 'no' }];
  const lookup = {
    card: () => null,
    source: (q: { quote: string }) => (q.quote === 'yes' ? { chapterId: newId(), quote: q.quote } : null),
  };
  const place = (id: string) => ({ id, label: id, card: null });
  const link = (from: string, to: string, ok: boolean) => ({
    from,
    to,
    direction: null,
    distance: null,
    quotes: quote(ok),
  });

  it('drops links without evidence and the places they leave alone', () => {
    const result = resolveDiagram(
      {
        type: 'places',
        places: [place('a'), place('b'), place('c')],
        links: [link('a', 'b', true), link('b', 'c', false)],
        unknown: [],
      },
      lookup,
    );
    expect(result?.diagram).toMatchObject({
      places: [{ id: 'a' }, { id: 'b' }],
      links: [{ from: 'a', to: 'b' }],
    });
  });

  it('returns null when nothing is proven', () => {
    const places = [place('a'), place('b')];
    expect(
      resolveDiagram({ type: 'places', places, links: [link('a', 'b', false)], unknown: [] }, lookup),
    ).toBeNull();
  });
});

describe('contract', () => {
  it('accepts an operation only with the payload of its type', () => {
    const input: OpInput = { type: 'read.tick', payload: { bookId: newId(), chapterIds: [newId()] } };
    const op = { opId: newId(), at: now(), ...input };
    expect(Op.parse(op)).toEqual(op);
    expect(Op.safeParse({ ...op, type: 'note.delete' }).success).toBe(false);
    expect(Op.safeParse({ ...op, type: 'unknown' }).success).toBe(false);
  });

  it('builds addresses', () => {
    const id = newId();
    expect(buildUrl(api.sync, { query: { book: id, since: 4 } })).toBe(`/api/sync?book=${id}&since=4`);
    expect(() => buildUrl(api.retryJob)).toThrow();
    const files = { blur: 'b', thumb: null, screen: null, original: null };
    expect(imageUrl({ files }, 'screen')).toBe('/img/b');
  });

  it('only returns to local paths after signing in again', () => {
    const ok = (next: string) => api.renewSession.query.safeParse({ next }).success;
    expect(ok('/books/1')).toBe(true);
    for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example'])
      expect(ok(next)).toBe(false);
  });
});

describe('wholeSentences', () => {
  const text = 'The lamp was out. “Who was it?” she asked the empty hall. Nobody answered.\n\nIt rained';
  it('shows a quote with the sentences around it', () => {
    expect(wholeSentences(text, 'she asked the empty', 400)).toBe('she asked the empty hall.');
    expect(wholeSentences(text, 'lamp was out', 400)).toBe('The lamp was out.');
    expect(wholeSentences(text, 'out. “Who was', 400)).toBe('The lamp was out. “Who was it?”');
    expect(wholeSentences(text, 'it rained', 400)).toBe('It rained');
  });
  it('keeps a quote that it cannot complete', () => {
    expect(wholeSentences(text, 'not in the text', 400)).toBe('not in the text');
    expect(wholeSentences(text, 'lamp was out', 14)).toBe('lamp was out');
  });
});
