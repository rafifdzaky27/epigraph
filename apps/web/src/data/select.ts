import {
  byReadingOrder,
  type Card,
  type Chapter,
  chapterLabel,
  completeMarks,
  type Id,
  inReadingOrder,
  type Mystery,
  type Note,
  type Relationship,
  readChapters,
  scopeLabel,
  suggestTicks,
  sureNames,
} from '@epigraph/shared';
import { paths } from '../routes';
import { searchCards } from './search';
import type {
  AskView,
  CardFilter,
  CardScene,
  CardView,
  DeviceRows,
  LibraryView,
  MysteryFilter,
  MysteryView,
  NoteFilter,
  NoteView,
  PreviouslyItem,
  RecapView,
  Suggestion,
} from './types';

/**
 * Turns the rows of one book into what the hooks return. Pure, so that the fixture and the Dexie version
 * give the same results.
 */

const PREVIOUSLY_CHAPTERS = 3;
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

/** By name. With a search the best matches come first. */
export const selectCards = (rows: DeviceRows, bookId: Id, filter: CardFilter = {}): Card[] => {
  const cards = [...rows.card.values()]
    .filter(inScope(rows, bookId))
    .filter((card) => !filter.kind || card.kind === filter.kind);
  return filter.search?.trim()
    ? searchCards(cards, filter.search)
    : cards.sort((a, b) => a.name.localeCompare(b.name));
};

export const selectUpdatedCards = (rows: DeviceRows, bookId: Id, limit: number): Card[] =>
  selectCards(rows, bookId)
    .filter((card) => !card.seenAt || card.seenAt < card.updatedAt)
    .sort((a, b) => newestFirst(a.updatedAt, b.updatedAt))
    .slice(0, limit);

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

export const selectCard = (rows: DeviceRows, cardId: Id): CardView | null => {
  const card = rows.card.get(cardId);
  if (!card) return null;
  const relationships = withoutOverruled([...rows.relationship.values()]).flatMap((relationship) => {
    const direction = relationship.fromCardId === cardId ? ('from' as const) : ('to' as const);
    const otherId = direction === 'from' ? relationship.toCardId : relationship.fromCardId;
    if (direction === 'to' && relationship.toCardId !== cardId) return [];
    const other = rows.card.get(otherId);
    return other ? [{ relationship, other, direction }] : [];
  });
  const mysteries = [...rows.mystery.values()].filter((mystery) => mystery.cardIds.includes(cardId));
  return { card, relationships, mysteries, notes: notesOf(rows, cardId) };
};

/**
 * Pictures of recaps that show a card. The caption often says only "a young man", so the description of the
 * picture counts too.
 */
export const selectCardScenes = (rows: DeviceRows, cardId: Id): CardScene[] => {
  const card = rows.card.get(cardId);
  if (!card) return [];
  const names = sureNames(card);
  const cards = [...rows.card.values()];
  // A name can stand inside a longer one, or belong to several cards. The marks of a text settle that.
  const isNamedIn = (text: string) =>
    names.some((name) => text.includes(name)) &&
    completeMarks({ text, marks: [] }, cards).marks.some(({ targetId }) => targetId === cardId);
  const seen = new Set([card.heroImageId, ...card.images.map(({ imageId }) => imageId)]);
  return [...rows.recap.values()]
    .flatMap((recap) => {
      const chapter = rows.chapter.get(recap.chapterId);
      return chapter ? [{ chapter, blocks: recap.body?.blocks ?? [] }] : [];
    })
    .sort((a, b) => byReadingOrder(b.chapter, a.chapter))
    .flatMap(({ chapter, blocks }) =>
      blocks.flatMap((block) => {
        const image = block.type === 'picture' && rows.image.get(block.imageId);
        if (!image || seen.has(image.id)) return [];
        if (block.cardId !== cardId && !isNamedIn(`${block.caption}\n${image.description ?? ''}`)) return [];
        seen.add(image.id);
        return [{ image, caption: block.caption, chapter }];
      }),
    );
};

export const selectRelationships = (rows: DeviceRows, bookId: Id) => {
  const cards = selectCards(rows, bookId);
  const known = new Set(cards.map((card) => card.id));
  const relationships = withoutOverruled([...rows.relationship.values()]).filter(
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

export const selectAsk = (rows: DeviceRows, bookId: Id): Omit<AskView, 'ask' | 'cancel' | 'retry'> => {
  const chapters = selectChapters(rows, bookId);
  const latest = readChapters(chapters).at(-1);
  const recap = latest ? selectRecap(rows, latest.id)?.recap : null;
  return {
    questions: [...rows.question.values()]
      .filter((question) => question.bookId === bookId)
      .sort((a, b) => newestFirst(b.askedAt, a.askedAt)),
    scope: scopeLabel(chapters),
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
