import {
  type AiMention,
  type AiQuote,
  type AiText,
  type Block,
  type Card,
  type CardFact,
  type Clue,
  chapterKey,
  createQuoteFinder,
  type EntityMap,
  type Image,
  type ImageFiles,
  type MarkRequest,
  type Mystery,
  type MysteryAnswer,
  markText,
  type Palette,
  type PicturesShown,
  parseChapterKey,
  type QuoteMatch,
  RECAP_VERSION,
  type RecapBody,
  resolveDiagram,
  type ServerStatus,
  type Source,
  type SyncRow,
  type SyncType,
  type TextBlock,
  uniqueSources,
  wholeSentences,
} from '../../src/index';
import { recapOutputs } from './ai-outputs';
import { BOOK_AUTHOR, BOOK_TITLE, chapters, chapterText, PART_TITLES, SERIES_NAME } from './chapters';
import { type FixtureImage, fixtureDataUrl } from './images';

/**
 * The rows a device would hold for the fixture novel, for a given set of ticked chapters. Built straight
 * from the AI outputs, so it also shows what the pipeline and the visibility rules should produce.
 */

const KINDS = [
  'user',
  'series',
  'book',
  'chapter',
  'recap',
  'card',
  'fact',
  'relationship',
  'mystery',
  'clue',
  'answer',
  'image',
  'file',
  'block',
  'settings',
  'other',
] as const;

/** A valid UUIDv7 that is the same in every run. */
export const fixtureId = (kind: (typeof KINDS)[number], n: number): string =>
  `019b0000-${(KINDS.indexOf(kind) + 1).toString(16).padStart(4, '0')}-7000-8000-${n.toString(16).padStart(12, '0')}`;

export const fixtureIds = {
  user: fixtureId('user', 1),
  series: fixtureId('series', 1),
  book: fixtureId('book', 1),
  settings: fixtureId('settings', 1),
  chapter: (ord: number) => fixtureId('chapter', ord),
  recap: (ord: number) => fixtureId('recap', ord),
  image: (name: 'cover' | 'bird' | 'map' | 'keeper' | 'tessa') =>
    fixtureId('image', ['cover', 'bird', 'map', 'keeper', 'tessa'].indexOf(name)),
} as const;

const time = (ord: number, second = 0) =>
  `2026-01-${String(ord + 1).padStart(2, '0')}T20:00:${String(second).padStart(2, '0')}.000Z`;

const palette: Palette = { background: '#121c2c', glow: '#264a5c', accent: '#f0be5a' };

const finders = new Map(chapters.map((chapter) => [chapter.ord, createQuoteFinder(chapterText(chapter))]));

/** Finds a quote of the AI in the fixture text. */
export const findFixtureQuote = (quote: AiQuote): (QuoteMatch & { ord: number }) | null => {
  const ord = parseChapterKey(quote.chapter)?.ord;
  const match = ord === undefined ? null : (finders.get(ord)?.(quote.quote) ?? null);
  return ord === undefined || !match ? null : { ...match, ord };
};

/** A clue is stored with the sentences around it. */
const wholeFixtureQuote = (ord: number, quote: string): string | null => {
  const chapter = chapters.find((one) => one.ord === ord);
  const found = findFixtureQuote({ chapter: chapterKey(ord), quote });
  return chapter && found ? wholeSentences(chapterText(chapter), found.text, 400) : null;
};

/** Card and mystery ids by every name or question that the AI outputs use for them. */
const cardIds = new Map<string, string>();
const mysteryIds = new Map<string, string>();
for (const chapter of chapters) {
  for (const update of recapOutputs[chapter.ord]?.cards ?? []) {
    const known = cardIds.get(update.ref ?? update.name);
    cardIds.set(update.name, known ?? fixtureId('card', new Set(cardIds.values()).size + 1));
  }
  for (const update of recapOutputs[chapter.ord]?.mysteries ?? []) {
    if (!mysteryIds.has(update.question)) {
      mysteryIds.set(update.question, fixtureId('mystery', mysteryIds.size + 1));
    }
  }
}
export const fixtureCardId = (name: string): string => {
  const id = cardIds.get(name);
  if (!id) throw new Error(`No fixture card named ${name}`);
  return id;
};
export const fixtureMysteryId = (question: string): string => {
  const id = mysteryIds.get(question);
  if (!id) throw new Error(`No fixture mystery "${question}"`);
  return id;
};

const imageKinds = ['cover', 'bird', 'map', 'keeper', 'tessa'] as const;
const pictures: Record<(typeof imageKinds)[number], FixtureImage> = {
  cover: 'cover',
  bird: 'bird',
  map: 'map',
  keeper: 'portrait',
  tessa: 'portrait',
};

const fileId = (name: (typeof imageKinds)[number], blur: boolean) =>
  fixtureId('file', imageKinds.indexOf(name) * 2 + (blur ? 1 : 0));

/** The picture behind a file id of the fixture rows, as a data URL. */
export const fixtureFileUrl = (id: string): string | null => {
  for (const name of imageKinds) {
    if (id === fileId(name, true)) return fixtureDataUrl('blur');
    if (id === fileId(name, false)) return fixtureDataUrl(pictures[name]);
  }
  return null;
};

export interface TinyNovelOptions {
  /** The `ord` of every ticked chapter. */
  read: Iterable<number>;
  showUnreadTitles?: boolean;
  pictures?: PicturesShown;
  /** Accepts the proposed answer to the lamp mystery instead of leaving it for review. */
  acceptAnswer?: boolean;
}

export const allOrds = (upTo = chapters.length - 1): number[] =>
  chapters.map((chapter) => chapter.ord).filter((ord) => ord <= upTo);

export const tinyNovelRows = (options: TinyNovelOptions): SyncRow[] => {
  const { showUnreadTitles = false, pictures = 'all', acceptAnswer = false } = options;
  const read = new Set(options.read);
  const readOrds = allOrds().filter((ord) => read.has(ord));
  const rows: SyncRow[] = [];
  let rev = 0;
  const put = <T extends SyncType>(type: T, data: EntityMap[T]) => {
    rev += 1;
    rows.push({ type, id: data.id, rev, data } as SyncRow);
  };

  const source = (quote: AiQuote): Source | null => {
    const match = findFixtureQuote(quote);
    return match && read.has(match.ord)
      ? { chapterId: fixtureIds.chapter(match.ord), quote: match.text }
      : null;
  };
  const sourcesOf = (quotes: AiQuote[]) =>
    uniqueSources(quotes.map(source).filter((found) => found !== null));
  const depsOf = (ord: number, quotes: AiQuote[]): string[] => {
    const ords = new Set([ord, ...quotes.flatMap((quote) => parseChapterKey(quote.chapter)?.ord ?? [])]);
    return [...ords].sort((a, b) => a - b).map(fixtureIds.chapter);
  };
  const visible = (deps: string[]) =>
    deps.every((id) => readOrds.some((ord) => fixtureIds.chapter(ord) === id));
  const marksOf = (mentions: AiMention[]): MarkRequest[] =>
    mentions.flatMap(({ phrase, kind, ref }) => {
      const targetId = (kind === 'card' ? cardIds : mysteryIds).get(ref);
      return targetId ? [{ phrase, target: kind, targetId }] : [];
    });

  put('settings', { id: fixtureIds.settings, showUnreadTitles, pictures });
  put('series', { id: fixtureIds.series, name: SERIES_NAME });
  const furthest = readOrds.at(-1);
  put('book', {
    id: fixtureIds.book,
    seriesId: fixtureIds.series,
    seriesNumber: 1,
    title: BOOK_TITLE,
    author: BOOK_AUTHOR,
    cover: {
      imageId: fixtureIds.image('cover'),
      files: {
        blur: fileId('cover', true),
        thumb: fileId('cover', false),
        screen: fileId('cover', false),
        original: fileId('cover', false),
      },
      width: 400,
      height: 600,
    },
    spine: null,
    hero: null,
    palette,
    backdrop: fixtureDataUrl('blur'),
    chaptersTotal: chapters.length,
    chaptersRead: readOrds.length,
    furthestChapterId: furthest === undefined ? null : fixtureIds.chapter(furthest),
    story: null,
    addedAt: time(0),
  });

  const partsRead = new Set(
    chapters.filter((chapter) => read.has(chapter.ord)).map((chapter) => chapter.part),
  );
  for (const chapter of chapters) {
    const isRead = read.has(chapter.ord);
    const showTitle = isRead || showUnreadTitles;
    const showPart = chapter.part === null || partsRead.has(chapter.part) || showUnreadTitles;
    put('chapter', {
      id: fixtureIds.chapter(chapter.ord),
      bookId: fixtureIds.book,
      ord: chapter.ord,
      kind: chapter.kind,
      number: chapter.number,
      title: showTitle ? chapter.title : null,
      titleHidden: !showTitle,
      part: chapter.part,
      partTitle: chapter.part !== null && showPart ? (PART_TITLES[chapter.part] ?? null) : null,
      partTitleHidden: !showPart,
      read: isRead,
      readAt: isRead ? time(chapter.ord) : null,
      recapState: isRead ? 'ready' : 'none',
      recapError: null,
      recapJobId: null,
    });
  }

  const putImage = (
    name: (typeof imageKinds)[number],
    size: [width: number, height: number],
    data: Partial<Image> & Pick<Image, 'origin' | 'deps'>,
  ) => {
    if (!visible(data.deps)) return;
    const clear = data.blurOnly ? null : fileId(name, false);
    const files: ImageFiles = { blur: fileId(name, true), thumb: clear, screen: clear, original: clear };
    put('image', {
      id: fixtureIds.image(name),
      bookId: fixtureIds.book,
      blurOnly: false,
      files,
      chapterId: null,
      description: null,
      artist: null,
      sourceName: null,
      sourceUrl: null,
      rating: null,
      width: size[0],
      height: size[1],
      palette,
      generated: null,
      addedAt: time(0),
      ...data,
    });
  };
  putImage('cover', [400, 600], { origin: 'book', deps: [], description: 'Cover' });
  putImage('bird', [480, 360], {
    origin: 'book',
    deps: [fixtureIds.chapter(3)],
    chapterId: fixtureIds.chapter(3),
    description: 'Sketch of a tall bird',
  });
  // The map stands between two chapters, so the later one unlocks it.
  putImage('map', [640, 480], {
    origin: 'book',
    deps: [fixtureIds.chapter(8)],
    chapterId: fixtureIds.chapter(8),
    description: 'Map of the bay',
  });
  putImage('keeper', [400, 500], {
    origin: 'fanart',
    deps: [fixtureIds.chapter(8)],
    description: 'A masked figure in a long coat',
    artist: 'Example Artist',
    sourceName: 'example.com',
    sourceUrl: 'https://example.com/art/keeper',
  });
  putImage('tessa', [400, 500], {
    origin: 'fanart',
    blurOnly: true,
    deps: [fixtureIds.chapter(1)],
    artist: 'Example Artist',
    sourceName: 'example.com',
    sourceUrl: 'https://example.com/art/girl',
  });
  const pictureOf: Record<string, string> = {
    [fixtureCardId('Tollbird')]: fixtureIds.image('bird'),
    [fixtureCardId('The keeper')]: fixtureIds.image('keeper'),
  };

  for (const ord of readOrds) {
    const output = recapOutputs[ord];
    if (!output) continue;
    const texts: AiText[] = [...output.points, ...output.explained, ...output.missed, ...output.scenes];
    const evidence = texts.flatMap((item) => item.quotes);
    for (const { visual } of output.points) {
      if (visual?.type !== 'diagram') continue;
      const { diagram } = visual;
      if (diagram.type === 'positions')
        evidence.push(...[...diagram.items, ...diagram.moves].flatMap((x) => x.quotes));
      else
        evidence.push(
          ...(diagram.type === 'timeline' ? diagram.events : diagram.links).flatMap((x) => x.quotes),
        );
    }
    const deps = depsOf(ord, evidence);
    if (!visible(deps)) continue;

    const seen = new Set<string>();
    let blockNumber = ord * 100;
    const blockId = () => fixtureId('block', blockNumber++);
    const textBlock = (item: AiText & { title?: string }): TextBlock => ({
      type: 'text',
      id: blockId(),
      ...(item.title && { title: item.title }),
      body: markText(item.text, marksOf(item.mentions), seen),
      sources: sourcesOf(item.quotes),
    });
    const blocks = output.points.flatMap((item): Block[] => {
      const block = textBlock(item);
      if (item.visual?.type === 'diagram') {
        const resolved = resolveDiagram(item.visual.diagram, {
          card: (ref) => cardIds.get(ref) ?? null,
          source,
        });
        return resolved
          ? [block, { type: 'diagram', id: blockId(), caption: item.visual.caption, ...resolved }]
          : [block];
      }
      const cardId = item.visual?.card ? fixtureCardId(item.visual.card) : null;
      const imageId = cardId ? pictureOf[cardId] : undefined;
      return item.visual && imageId
        ? [block, { type: 'picture', id: blockId(), imageId, caption: item.visual.caption, cardId }]
        : [block];
    });
    const body: RecapBody = {
      version: RECAP_VERSION,
      summary: output.summary,
      blocks,
      explained: output.explained.map(textBlock),
      missed: output.missed.map(textBlock),
      scenes: output.scenes.map((item) => {
        const { type: _, ...block } = textBlock(item);
        return { ...block, title: item.title };
      }),
      cardIds: [...new Set(output.cards.map((update) => fixtureCardId(update.name)))],
      mysteryIds: [...new Set(output.mysteries.map((update) => fixtureMysteryId(update.question)))],
      suggestedQuestions: output.suggestedQuestions,
      doubtfulPictures: 0,
    };
    put('recap', {
      id: fixtureIds.recap(ord),
      bookId: fixtureIds.book,
      chapterId: fixtureIds.chapter(ord),
      deps,
      body,
      picturesState: 'done',
      createdAt: time(ord),
    });
  }

  let factNumber = 0;
  const cards = new Map<string, Card>();
  /** The chapter that first gives a name, by card and name. */
  const named = new Map<string, string>();
  for (const ord of allOrds()) {
    for (const update of recapOutputs[ord]?.cards ?? []) {
      const chapterId = fixtureIds.chapter(ord);
      const facts = update.facts.map(
        (fact, index): CardFact => ({
          id: fixtureId('fact', ++factNumber),
          chapterId,
          deps: [chapterId],
          text: fact.text,
          quote: findFixtureQuote({ chapter: chapterKey(ord), quote: fact.quote })?.text ?? null,
          addedAt: time(ord, index),
        }),
      );
      if (!read.has(ord)) continue;
      const id = fixtureCardId(update.name);
      const old = cards.get(id);
      const names = new Set([
        ...(old ? [old.name, ...old.aliases] : []),
        ...update.aliases.map((a) => a.name),
      ]);
      names.delete(update.name);
      const firstChapter = (name: string) => {
        const key = `${id} ${name}`;
        const first = named.get(key) ?? chapterId;
        named.set(key, first);
        return first;
      };
      const heroImageId = pictureOf[id] ?? null;
      const hasHero = rows.some((row) => row.type === 'image' && row.id === heroImageId);
      const tessa = id === fixtureCardId('Tessa Venn');
      cards.set(id, {
        id,
        seriesId: fixtureIds.series,
        bookId: null,
        kind: update.kind,
        name: update.name,
        aliases: [...names],
        summary: update.summary,
        edited: { name: false, aliases: false, summary: false },
        textDeps: {
          name: [firstChapter(update.name)],
          aliases: [...new Set([...names].map(firstChapter))],
          summary: [...(old?.textDeps.summary ?? []), chapterId],
        },
        heroImageId: hasHero ? heroImageId : null,
        images:
          hasHero && heroImageId
            ? [{ imageId: heroImageId, role: 'gallery' }]
            : tessa
              ? [{ imageId: fixtureIds.image('tessa'), role: 'gallery' }]
              : [],
        facts: [...(old?.facts ?? []), ...facts],
        latestChapterId: chapterId,
        updatedAt: time(ord),
        // Everything up to the previous read chapter has been looked at.
        seenAt: ord === furthest ? (old?.updatedAt ?? null) : time(ord),
      });
    }
  }
  for (const data of cards.values()) put('card', data);

  let relationshipNumber = 0;
  for (const ord of allOrds()) {
    for (const item of recapOutputs[ord]?.relationships ?? []) {
      relationshipNumber += 1;
      if (!read.has(ord)) continue;
      const fromCardId = fixtureCardId(item.from);
      const toCardId = fixtureCardId(item.to);
      if (!cards.has(fromCardId) || !cards.has(toCardId)) continue;
      put('relationship', {
        id: fixtureId('relationship', relationshipNumber),
        seriesId: fixtureIds.series,
        bookId: null,
        fromCardId,
        toCardId,
        type: item.type,
        label: item.label,
        chapterId: fixtureIds.chapter(ord),
        quote: findFixtureQuote({ chapter: chapterKey(ord), quote: item.quote })?.text ?? null,
        deps: [fixtureIds.chapter(ord)],
      });
    }
  }

  let clueNumber = 0;
  const mysteries = new Map<string, Mystery>();
  for (const ord of allOrds()) {
    const chapterId = fixtureIds.chapter(ord);
    for (const update of recapOutputs[ord]?.mysteries ?? []) {
      const clues = update.clues.map(
        (clue, index): Clue => ({
          id: fixtureId('clue', ++clueNumber),
          chapterId,
          deps: [chapterId],
          text: clue.text,
          quote: wholeFixtureQuote(ord, clue.quote),
          origin: 'ai',
          addedAt: time(ord, index),
        }),
      );
      if (!read.has(ord)) continue;
      const id = fixtureMysteryId(update.question);
      const old = mysteries.get(id);
      const about = update.cards.map(fixtureCardId).filter((cardId) => cards.has(cardId));
      mysteries.set(id, {
        id,
        seriesId: fixtureIds.series,
        bookId: null,
        question: update.question,
        origin: 'ai',
        deps: old?.deps ?? [chapterId],
        status: 'open',
        statusSetByReader: null,
        readerAnswer: null,
        theory: null,
        cardIds: [...new Set([...(old?.cardIds ?? []), ...about])],
        clues: [...(old?.clues ?? []), ...clues],
        answers: [],
        createdAt: old?.createdAt ?? time(ord),
        updatedAt: time(ord),
        seenAt: ord === furthest ? (old?.updatedAt ?? null) : time(ord, 59),
      });
    }
    for (const proposal of recapOutputs[ord]?.proposedAnswers ?? []) {
      const mystery = mysteries.get(fixtureMysteryId(proposal.mystery));
      if (!read.has(ord) || !mystery) continue;
      const answer: MysteryAnswer = {
        id: fixtureId('answer', ord),
        text: proposal.answer,
        sources: sourcesOf(proposal.quotes),
        deps: depsOf(ord, proposal.quotes),
        state: acceptAnswer ? 'accepted' : 'proposed',
        addedAt: time(ord),
      };
      mysteries.set(mystery.id, {
        ...mystery,
        status: acceptAnswer ? 'solved' : 'open',
        answers: [answer, ...mystery.answers],
      });
    }
  }
  for (const data of mysteries.values()) put('mystery', data);

  return rows;
};

export const tinyNovelStatus = (): ServerStatus => ({
  ai: { state: 'ok', resetsAt: null, windows: [], checkedAt: null },
  pictures: { used: 0, limit: 20, resetsAt: '2026-01-02T00:00:00.000Z' },
  kosync: { configured: false, username: null, lastSeenAt: null, lastDevice: null, unmatchedDocuments: 0 },
  jobs: [],
  at: '2026-01-01T20:00:00.000Z',
});
