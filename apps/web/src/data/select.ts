import {
  type Book,
  type Bookmark,
  bookName,
  byReadingOrder,
  type Card,
  type Chapter,
  chapterLabel,
  completeMarks,
  type Id,
  type Image,
  inReadingOrder,
  type Mystery,
  type Note,
  type Relationship,
  readChapters,
  seriesScopeLabel,
  suggestTicks,
  sureNames,
} from '@epigraph/shared';
import { paths } from '../routes';
import { searchCards } from './search';
import type {
  AskView,
  CardFilter,
  CardPicture,
  CardScene,
  CardView,
  DeviceRows,
  EarlierStory,
  LeftBehindItem,
  LibraryView,
  MysteryFilter,
  MysteryView,
  NoteFilter,
  NoteView,
  PreviouslyItem,
  RecapView,
  StoryItem,
  Suggestion,
} from './types';

/**
 * Turns the rows of one book into what the hooks return. Pure, so that the fixture and the Dexie version
 * give the same results.
 */

const PREVIOUSLY_CHAPTERS = 3;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
const matches = (search: string | undefined, ...texts: string[]) => {
  const needle = search?.trim().toLowerCase();
  return !needle || texts.some((text) => text.toLowerCase().includes(needle));
};

/** Cards and mysteries of the book itself and of its series. */
const inScope = (rows: DeviceRows, bookId: Id) => {
  const seriesId = rows.book.get(bookId)?.seriesId ?? null;
  return (row: { seriesId: Id | null; bookId: Id | null }) =>
    row.bookId === bookId || (seriesId !== null && row.seriesId === seriesId);
};

export const selectLibrary = (rows: DeviceRows): LibraryView => ({
  books: [...rows.book.values()].sort((a, b) => newestFirst(a.addedAt, b.addedAt)),
  series: [...rows.series.values()].sort((a, b) => a.name.localeCompare(b.name)),
});

export const selectChapters = (rows: DeviceRows, bookId: Id): Chapter[] =>
  inReadingOrder([...rows.chapter.values()].filter((chapter) => chapter.bookId === bookId));

export const selectRecap = (rows: DeviceRows, chapterId: Id): RecapView | null => {
  const chapter = rows.chapter.get(chapterId);
  if (!chapter) return null;
  const recap = [...rows.recap.values()].find((row) => row.chapterId === chapterId) ?? null;
  return { chapter, recap };
};

export const selectPreviously = (rows: DeviceRows, bookId: Id): PreviouslyItem[] => {
  const recaps = new Map([...rows.recap.values()].map((recap) => [recap.chapterId, recap]));
  return readChapters(selectChapters(rows, bookId))
    .flatMap((chapter) => {
      const summary = recaps.get(chapter.id)?.body?.summary;
      return summary ? [{ chapter, summary }] : [];
    })
    .slice(-PREVIOUSLY_CHAPTERS);
};

/** The earlier books of the series that have a page, in reading order. */
export const selectStorySoFar = (rows: DeviceRows, bookId: Id): EarlierStory[] => {
  const here = rows.book.get(bookId);
  const place = here?.seriesNumber ?? null;
  if (!here?.seriesId || place === null) return [];
  return [...rows.book.values()]
    .filter(({ seriesId, seriesNumber }) => seriesId === here.seriesId && (seriesNumber ?? place) < place)
    .sort((a, b) => (a.seriesNumber ?? 0) - (b.seriesNumber ?? 0))
    .flatMap((book) => (book.story ? [{ book, story: book.story }] : []));
};

/** How many people "Where you left them" names at most. */
const LEFT_PEOPLE = 3;

/**
 * The leading characters who are not in the latest chapters, each with the last chapter that had them. A story
 * with several threads leaves one of them for many chapters.
 */
export const selectLeftBehind = (rows: DeviceRows, bookId: Id): LeftBehindItem[] => {
  const recaps = new Map([...rows.recap.values()].map((recap) => [recap.chapterId, recap.body]));
  const read = readChapters(selectChapters(rows, bookId)).filter(({ id }) => recaps.get(id));
  const people = selectCards(rows, bookId, { kind: 'character' }).sort(
    (a, b) => b.facts.length - a.facts.length,
  );
  const most = people[0]?.facts.length ?? 0;
  return people
    .filter(({ facts }) => facts.length * 3 >= most)
    .flatMap((card) => {
      const at = read.findLastIndex(({ id }) => recaps.get(id)?.cardIds.includes(card.id));
      const chapter = read[at];
      const summary = chapter && recaps.get(chapter.id)?.summary;
      return summary && at < read.length - PREVIOUSLY_CHAPTERS ? [{ card, chapter, summary }] : [];
    })
    .slice(0, LEFT_PEOPLE);
};

const MAX_FOUND = 12;
/** So much of a text is shown around the words that were found. */
const AROUND = 70;

const excerpt = (text: string, at: number): string => {
  const from = at <= AROUND ? 0 : text.indexOf(' ', at - AROUND) + 1;
  const to = at + AROUND * 2 >= text.length ? text.length : text.lastIndexOf(' ', at + AROUND * 2);
  return `${from > 0 ? '… ' : ''}${text.slice(from, to)}${to < text.length ? ' …' : ''}`;
};

/** Where the recaps tell about something, the latest chapter first. All words must stand in one paragraph. */
export const selectStory = (rows: DeviceRows, bookId: Id, search: string): StoryItem[] => {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.join('').length < 3) return [];
  const recaps = new Map([...rows.recap.values()].map((recap) => [recap.chapterId, recap.body]));
  return readChapters(selectChapters(rows, bookId))
    .toReversed()
    .flatMap((chapter): StoryItem[] => {
      const body = recaps.get(chapter.id);
      if (!body) return [];
      const texts = [
        ...body.blocks.flatMap((block) => (block.type === 'text' ? block.body.text : [])),
        ...body.scenes.map((scene) => scene.body.text),
        ...(body.explained ?? []).map((block) => block.body.text),
        ...body.missed.map((block) => block.body.text),
      ];
      const text = texts.find((one) => words.every((word) => one.toLowerCase().includes(word)));
      return text ? [{ chapter, text: excerpt(text, text.toLowerCase().indexOf(words[0] ?? '')) }] : [];
    })
    .slice(0, MAX_FOUND);
};

/** By name. With a search the best matches come first. */
export const selectCards = (rows: DeviceRows, bookId: Id, filter: CardFilter = {}): Card[] => {
  const cards = [...rows.card.values()]
    .filter(inScope(rows, bookId))
    .filter((card) => !filter.kind || card.kind === filter.kind);
  return filter.search?.trim()
    ? searchCards(cards, filter.search)
    : cards.sort((a, b) => a.name.localeCompare(b.name));
};

/** Those with news from the latest chapter first, and among them people and whoever matters most. */
export const selectUpdatedCards = (rows: DeviceRows, bookId: Id, limit: number): Card[] => {
  const order = new Map(readChapters(selectChapters(rows, bookId)).map(({ id }, index) => [id, index]));
  const place = ({ latestChapterId }: Card) => order.get(latestChapterId ?? '') ?? -1;
  return selectCards(rows, bookId)
    .filter((card) => card.kind !== 'term' && (!card.seenAt || card.seenAt < card.updatedAt))
    .sort(
      (a, b) =>
        place(b) - place(a) ||
        Number(b.kind === 'character') - Number(a.kind === 'character') ||
        b.facts.length - a.facts.length,
    )
    .slice(0, limit);
};

const notesOf = (rows: DeviceRows, targetId: Id): Note[] =>
  [...rows.note.values()]
    .filter((note) => note.targetId === targetId)
    .sort((a, b) => newestFirst(a.updatedAt, b.updatedAt));

/** Nobody is a parent and a sibling of the same person. The parent tie is stated, the other one was a guess. */
export const withoutOverruled = (relationships: readonly Relationship[]): Relationship[] => {
  const pair = ({ fromCardId, toCardId }: Relationship) => [fromCardId, toCardId].sort().join('|');
  const parents = new Set(relationships.filter(({ type }) => type === 'parent').map(pair));
  return relationships.filter((row) => row.type !== 'sibling' || !parents.has(pair(row)));
};

const CHANGING: Partial<Record<Relationship['type'], string>> = {
  parent: 'family',
  sibling: 'family',
  spouse: 'family',
  ally: 'stand',
  enemy: 'stand',
  other: 'other',
  serves: 'serves',
  leads: 'leads',
  member: 'member',
};

/** How things stand now: a tie that a later chapter changed is shown only as it is after that chapter. */
export const currentTies = (rows: DeviceRows): Relationship[] => {
  const ties = withoutOverruled([...rows.relationship.values()]);
  /** Reading order over all books of a series. Within one book the server settles who is family. */
  const ordOf = ({ chapterId, type }: Relationship) => {
    const chapter = rows.chapter.get(chapterId);
    if (!chapter) return -1;
    const book = (rows.book.get(chapter.bookId)?.seriesNumber ?? 0) * 1_000_000;
    return CHANGING[type] === 'family' ? book : book + chapter.ord;
  };
  const keyOf = ({ type, fromCardId, toCardId }: Relationship) => {
    const group = CHANGING[type];
    if (!group) return null;
    const pair = [fromCardId, toCardId];
    return [group, ...(group === 'stand' || group === 'family' ? pair.sort() : pair)].join('|');
  };
  const latest = new Map<string, number>();
  for (const tie of ties) {
    const key = keyOf(tie);
    if (key) latest.set(key, Math.max(latest.get(key) ?? -1, ordOf(tie)));
  }
  return ties.filter((tie) => {
    const key = keyOf(tie);
    return !key || latest.get(key) === ordOf(tie);
  });
};

export const selectCard = (rows: DeviceRows, cardId: Id): CardView | null => {
  const card = rows.card.get(cardId);
  if (!card) return null;
  const relationships = currentTies(rows).flatMap((relationship) => {
    const direction = relationship.fromCardId === cardId ? ('from' as const) : ('to' as const);
    const otherId = direction === 'from' ? relationship.toCardId : relationship.fromCardId;
    if (direction === 'to' && relationship.toCardId !== cardId) return [];
    const other = rows.card.get(otherId);
    return other ? [{ relationship, other, direction }] : [];
  });
  const mysteries = [...rows.mystery.values()].filter((mystery) => mystery.cardIds.includes(cardId));
  return { card, relationships, mysteries, notes: notesOf(rows, cardId) };
};

/** The picture, or null when it is not on the device or the reader wants no pictures of its kind. */
export const selectImage = (rows: DeviceRows, imageId: Id | null): Image | null => {
  const image = imageId && rows.image.get(imageId);
  if (!image) return null;
  const shown = [...rows.settings.values()][0]?.pictures ?? 'all';
  return shown === 'none' || (shown === 'no_ai' && image.origin === 'ai') ? null : image;
};

/**
 * Pictures of recaps that show a card. The caption often says only "a young man", so the description of the
 * picture counts too. A sentence writes a thing such as "a highstorm" with a small letter.
 */
export const selectCardScenes = (rows: DeviceRows, cardId: Id): CardScene[] => {
  const card = rows.card.get(cardId);
  if (!card) return [];
  const names = sureNames(card);
  const cards = [...rows.card.values()];
  // A name can stand inside a longer one, or belong to several cards. The marks of a text settle that.
  const isThing = card.kind !== 'character';
  const words = names.map(
    (name) => new RegExp(`(?<![\\p{L}])${escaped(name.toLowerCase())}s?(?![\\p{L}])`, 'u'),
  );
  const isNamedIn = (text: string) =>
    (isThing && words.some((word) => word.test(text.toLowerCase()))) ||
    (names.some((name) => text.includes(name)) &&
      completeMarks({ text, marks: [] }, cards).marks.some(({ targetId }) => targetId === cardId));
  const seen = new Set([card.heroImageId, ...card.images.map(({ imageId }) => imageId)]);
  return [...rows.recap.values()]
    .flatMap((recap) => {
      const chapter = rows.chapter.get(recap.chapterId);
      return chapter ? [{ chapter, blocks: recap.body?.blocks ?? [] }] : [];
    })
    .sort((a, b) => byReadingOrder(b.chapter, a.chapter))
    .flatMap(({ chapter, blocks }) =>
      blocks.flatMap((block) => {
        const image = block.type === 'picture' && selectImage(rows, block.imageId);
        if (!image || seen.has(image.id)) return [];
        if (block.cardId !== cardId && !isNamedIn(`${block.caption}\n${image.description ?? ''}`)) return [];
        seen.add(image.id);
        return [{ image, caption: block.caption, chapter }];
      }),
    );
};

/** Every clear picture of a card, in the order of its page: the main one, the others, then the scenes. */
export const selectCardPictures = (rows: DeviceRows, cardId: Id): CardPicture[] => {
  const card = rows.card.get(cardId);
  if (!card) return [];
  const own = [...new Set([card.heroImageId, ...card.images.map(({ imageId }) => imageId)])].flatMap((id) => {
    const image = selectImage(rows, id);
    return image ? [{ image, caption: '' }] : [];
  });
  return [...own, ...selectCardScenes(rows, cardId)].filter(({ image }) => !image.blurOnly);
};

export const selectRelationships = (rows: DeviceRows, bookId: Id) => {
  const cards = selectCards(rows, bookId);
  const known = new Set(cards.map((card) => card.id));
  const relationships = currentTies(rows).filter(
    (row) => known.has(row.fromCardId) && known.has(row.toCardId),
  );
  const linked = new Set(relationships.flatMap((row) => [row.fromCardId, row.toCardId]));
  return { cards: cards.filter((card) => linked.has(card.id)), relationships };
};

export const selectMysteries = (rows: DeviceRows, bookId: Id, filter: MysteryFilter = {}): Mystery[] =>
  [...rows.mystery.values()]
    .filter(inScope(rows, bookId))
    .filter(({ status, origin }) => {
      if (!filter.view) return true;
      return filter.view === 'mine' ? origin === 'user' : status === filter.view;
    })
    .sort((a, b) => newestFirst(a.updatedAt, b.updatedAt));

export const selectMystery = (rows: DeviceRows, mysteryId: Id): MysteryView | null => {
  const mystery = rows.mystery.get(mysteryId);
  if (!mystery) return null;
  const cards = mystery.cardIds.flatMap((id) => rows.card.get(id) ?? []);
  return { mystery, cards, notes: notesOf(rows, mysteryId) };
};

const noteTarget = (rows: DeviceRows, note: Note): NoteView['target'] => {
  const { bookId, targetId } = note;
  switch (note.targetType) {
    case 'book': {
      const book = rows.book.get(targetId);
      return book ? { label: book.title, to: paths.bookHome(bookId) } : null;
    }
    case 'chapter': {
      const chapter = rows.chapter.get(targetId);
      return chapter ? { label: chapterLabel(chapter), to: paths.chapterRecap(bookId, targetId) } : null;
    }
    case 'card': {
      const card = rows.card.get(targetId);
      return card ? { label: card.name, to: paths.cardDetail(bookId, targetId) } : null;
    }
    case 'mystery': {
      const mystery = rows.mystery.get(targetId);
      return mystery ? { label: mystery.question, to: paths.mysteryDetail(bookId, targetId) } : null;
    }
  }
};

export const selectNotes = (rows: DeviceRows, bookId: Id, filter: NoteFilter = {}): NoteView[] =>
  [...rows.note.values()]
    .filter((note) => note.bookId === bookId && (!filter.targetId || note.targetId === filter.targetId))
    .map((note) => ({ note, target: noteTarget(rows, note) }))
    .filter(({ note, target }) => matches(filter.search, note.text, target?.label ?? ''))
    .sort((a, b) => newestFirst(a.note.updatedAt, b.note.updatedAt));

/** The book and the others of its series, in their order. */
const booksOfSeries = (rows: DeviceRows, bookId: Id): Book[] => {
  const here = rows.book.get(bookId);
  if (!here?.seriesId) return here ? [here] : [];
  return [...rows.book.values()]
    .filter(({ seriesId }) => seriesId === here.seriesId)
    .sort((a, b) => (a.seriesNumber ?? 0) - (b.seriesNumber ?? 0));
};

/** One conversation for a whole series, because its books tell one story. */
export const selectAsk = (rows: DeviceRows, bookId: Id): Omit<AskView, 'ask' | 'cancel' | 'retry'> => {
  const books = booksOfSeries(rows, bookId).map((book) => ({
    book,
    isHere: book.id === bookId,
    chapters: selectChapters(rows, book.id),
  }));
  const ids = new Set([bookId, ...books.map(({ book }) => book.id)]);
  const latest = readChapters(selectChapters(rows, bookId)).at(-1);
  const recap = latest ? selectRecap(rows, latest.id)?.recap : null;
  return {
    questions: [...rows.question.values()]
      .filter((question) => ids.has(question.bookId))
      .sort((a, b) => newestFirst(b.askedAt, a.askedAt)),
    scope: seriesScopeLabel(books.map(({ book, ...rest }) => ({ ...rest, name: bookName(book) }))),
    read: books.flatMap(({ chapters }) => readChapters(chapters)),
    suggestions: recap?.body?.suggestedQuestions ?? [],
  };
};

export const selectSuggestion = (rows: DeviceRows, bookId: Id): Suggestion | null => {
  const position = [...rows.position.values()].find((row) => row.bookId === bookId && !row.dismissed);
  const chapter = position && rows.chapter.get(position.chapterId);
  if (!position || !chapter) return null;
  const toTick = suggestTicks(selectChapters(rows, bookId), position).sort(byReadingOrder);
  return toTick.length > 0 || !chapter.read ? { position, chapter, toTick } : null;
};

/** In reading order. */
export const selectBookmarks = (rows: DeviceRows, bookId: Id): Bookmark[] => {
  const ordOf = ({ chapterId }: Bookmark) => rows.chapter.get(chapterId)?.ord ?? 0;
  return [...rows.bookmark.values()]
    .filter((bookmark) => bookmark.bookId === bookId)
    .sort((a, b) => ordOf(a) - ordOf(b) || a.offset - b.offset);
};
