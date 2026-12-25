import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  allOrds,
  answerOutputs,
  buildTinyNovelEpub,
  chapters,
  chapterText,
  fakeOutput,
  findFixtureQuote,
  fixtureCardId,
  fixtureDataUrl,
  fixtureIds,
  LAMP_MYSTERY,
  recapOutputs,
  tinyNovelRows,
} from '../fixtures/tiny-novel/index';
import {
  AI_SCHEMAS,
  type AiQuote,
  aiJsonSchema,
  BACKDROP_MAX_LENGTH,
  normalizeText,
  SyncRow,
} from '../src/index';

const collectQuotes = (value: unknown, ord: number, found: AiQuote[] = []): AiQuote[] => {
  if (Array.isArray(value)) for (const item of value) collectQuotes(item, ord, found);
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.quote === 'string') {
      found.push({
        chapter: typeof record.chapter === 'string' ? record.chapter : `ch-${ord}`,
        quote: record.quote,
      });
    }
    for (const item of Object.values(record)) collectQuotes(item, ord, found);
  }
  return found;
};

describe('fixture novel', () => {
  it('has a prologue, 12 chapters and 2 interludes in reading order', () => {
    expect(chapters.map((chapter) => chapter.ord)).toEqual(chapters.map((_, index) => index));
    expect(chapters.filter((chapter) => chapter.kind === 'chapter')).toHaveLength(12);
    expect(chapters.filter((chapter) => chapter.kind === 'interlude')).toHaveLength(2);
  });

  it('has a marker in every chapter that occurs nowhere else', () => {
    for (const chapter of chapters) {
      const holders = chapters.filter((other) =>
        normalizeText(chapterText(other)).includes(normalizeText(chapter.marker)),
      );
      expect(holders.map((other) => other.ord)).toEqual([chapter.ord]);
    }
  });

  it.each(chapters.map((chapter) => chapter.ord))(
    'has a valid, fully quoted recap output for ord %i',
    (ord) => {
      const output = AI_SCHEMAS.recap.parse(recapOutputs[ord]);
      const quotes = collectQuotes(output, ord);
      expect(quotes.length).toBeGreaterThan(3);
      for (const quote of quotes) {
        const match = findFixtureQuote(quote);
        expect(match, `${quote.chapter}: ${quote.quote}`).not.toBeNull();
        expect(match?.ord).toBeLessThanOrEqual(ord);
      }
    },
  );

  it('never names a later chapter in an output', () => {
    for (const chapter of chapters) {
      const text = normalizeText(JSON.stringify(recapOutputs[chapter.ord]));
      for (const later of chapters.filter((other) => other.ord > chapter.ord)) {
        expect(text).not.toContain(normalizeText(later.marker));
      }
    }
  });

  it('has valid answers with real quotes', () => {
    for (const { output } of answerOutputs) {
      AI_SCHEMAS.answer.parse(output);
      for (const quote of collectQuotes(output, 0))
        expect(findFixtureQuote(quote), quote.quote).not.toBeNull();
    }
  });

  it('answers a question only from the chapters in the prompt', () => {
    const prompt = (ords: number[]) => ords.map((ord) => `<chapter key="ch-${ord}" label="x">`).join('');
    const early = fakeOutput('answer', { subject: LAMP_MYSTERY, prompt: prompt([0, 1, 5]) });
    expect(early?.status).toBe('not_revealed');
    expect(early?.clues.map((clue) => clue.chapter)).toEqual(['ch-0', 'ch-5']);
    const late = fakeOutput('answer', { subject: LAMP_MYSTERY, prompt: prompt(allOrds(10)) });
    expect(late?.status).toBe('answered');
  });

  it('turns every AI schema into plain JSON Schema', () => {
    for (const schema of Object.values(AI_SCHEMAS))
      expect(aiJsonSchema(schema)).toMatchObject({ type: 'object' });
  });
});

describe('fixture rows', () => {
  it.each([[], allOrds(4), allOrds(10), [0, 1, 2, 8], allOrds()])('are valid for %j', (...read) => {
    for (const row of tinyNovelRows({ read: read.flat() })) SyncRow.parse(row);
  });

  it('hold nothing from unread chapters', () => {
    for (const last of allOrds()) {
      const text = normalizeText(JSON.stringify(tinyNovelRows({ read: allOrds(last) })));
      for (const chapter of chapters.filter((other) => other.ord > last)) {
        expect(text.includes(normalizeText(chapter.marker)), chapter.marker).toBe(false);
        expect(text.includes(normalizeText(`title ${chapter.title}`)), chapter.title).toBe(false);
      }
    }
  });

  it('rename the bird only after the chapter that names it', () => {
    const bird = (read: number[]) =>
      tinyNovelRows({ read }).find((row) => row.type === 'card' && row.id === fixtureCardId('Tollbird'))
        ?.data;
    expect(bird(allOrds(2))).toMatchObject({ name: 'Grey bird', aliases: [] });
    expect(bird(allOrds(3))).toMatchObject({ name: 'Tollbird', aliases: ['Grey bird'] });
  });

  it('hide a recap that cites an unticked chapter', () => {
    const recaps = (read: number[]) =>
      tinyNovelRows({ read })
        .filter((row) => row.type === 'recap')
        .map((row) => row.id);
    expect(recaps(allOrds(9))).toContain(fixtureIds.recap(9));
    expect(recaps(allOrds(9).filter((ord) => ord !== 3))).not.toContain(fixtureIds.recap(9));
  });

  it('keep the page background small', () => {
    expect(fixtureDataUrl('blur').length).toBeLessThanOrEqual(BACKDROP_MAX_LENGTH);
  });
});

describe('fixture EPUB', () => {
  it.each([2, 3] as const)('is a complete EPUB %i file', (version) => {
    const bytes = buildTinyNovelEpub({ version });
    expect(strFromU8(bytes.subarray(30, 38))).toBe('mimetype');
    expect(strFromU8(bytes.subarray(38, 58))).toBe('application/epub+zip');
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain(version === 3 ? 'OEBPS/nav.xhtml' : 'OEBPS/toc.ncx');
    const book = Object.entries(files)
      .filter(([name]) => /chapter\d+\.xhtml$/.test(name))
      .map(([, data]) => strFromU8(data))
      .join('\n');
    for (const chapter of chapters) expect(book).toContain(chapter.marker);
    expect(Object.keys(files).filter((name) => /chapter\d+\.xhtml$/.test(name))).toHaveLength(
      version === 3 ? 15 : 14,
    );
  });
});
