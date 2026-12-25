import {
  ApiError,
  type Card,
  type CardKind,
  type ChapterKind,
  chapterKey,
  chapterLabel,
  type Id,
  normalizeText,
  type PictureSubject,
  type PictureTarget,
} from '@epigraph/shared';
import { holdsName } from '../db/holds-name';
import type { Db } from '../db/index';
import { type PromptContext, promptContext, readChapterTexts, visibleRow } from '../db/visible';
import { JobError } from '../jobs/index';
import { areTicked } from '../pipeline/evidence';
import { createNameSources, namesOfCards } from '../pipeline/names';
import { type PictureWish, pictureWishes } from '../pipeline/wishes';

/** From this many facts on, the book says much about a card, and its picture matters most. */
export const MAIN_FACTS = 10;

/** What a picture should show. Built from visible rows only. */
export interface Subject {
  bookId: Id;
  /** For the check and the search, for example the name of a card or the caption of a recap picture. */
  name: string;
  kind: CardKind | PictureSubject;
  cardId: Id | null;
  /** Words for the web search. */
  query: string;
  /** Other words for the same, for when the first ones find nothing. Built from names that the reader knows. */
  otherQueries?: string[];
  /** Ticked chapters that the subject comes from, in reading order. Never empty. */
  chapterIds: Id[];
  /** Chapters behind `name` and `query`. Every picture that these words find or describe needs them. */
  nameDeps: Id[];
}

/** Every chapter behind the words of a subject. */
export const chaptersOf = (subject: Subject): Id[] => [...subject.chapterIds, ...subject.nameDeps];

/**
 * Stops a job whose chapters are not all ticked any more. Call it directly before words of the book leave the
 * server, because the reader can untick a chapter while a job waits for pictures or for the AI.
 */
export const requireTicked = (db: Db, ownerId: Id, chapterIds: Id[]): void => {
  if (!areTicked(db, ownerId, chapterIds)) throw new JobError('ai_cancelled', { reason: 'cancelled' });
};

export interface ReadChapter {
  id: Id;
  key: string;
  label: string;
}

/** `picture_requests.target_key`. */
export const targetKey = (target: PictureTarget): string => {
  if (target.type === 'card') return `card:${target.cardId}`;
  if (target.type === 'book') return `book:${target.bookId}`;
  return `recap_block:${target.recapId}:${target.blockId}`;
};

/** The ticked chapters of a book and of the other books in its series, in reading order. */
export const readChaptersOf = (db: Db, ownerId: Id, bookId: Id): ReadChapter[] =>
  db
    .prepare<
      { ownerId: Id; bookId: Id },
      { id: Id; ord: number; kind: ChapterKind; number: number | null; other: number | null }
    >(
      `SELECT ch.id, ch.ord, ch.kind, ch.number,
         CASE WHEN b.id = here.id THEN NULL ELSE coalesce(b.series_number, 0) END AS other
       FROM books here
       JOIN books b ON b.owner_id = :ownerId AND b.state = 'active' AND b.deleted_at IS NULL
         AND (b.id = here.id OR b.series_id = here.series_id)
       JOIN chapters ch ON ch.book_id = b.id AND ch.included = 1
       JOIN reads r ON r.owner_id = :ownerId AND r.chapter_id = ch.id
       WHERE here.id = :bookId AND here.owner_id = :ownerId
       ORDER BY coalesce(b.series_number, 0), ch.ord`,
    )
    .all({ ownerId, bookId })
    .map((row) => ({
      id: row.id,
      key: chapterKey(row.ord, row.other ?? undefined),
      label: chapterLabel(row),
    }));

interface BookNames {
  title: string;
  author: string | null;
  series: string | null;
}

export const bookNames = (db: Db, ownerId: Id, bookId: Id): BookNames => {
  const book = db
    .prepare<[Id, Id], BookNames>(
      `SELECT b.title, b.author, s.name AS series FROM books b LEFT JOIN series s ON s.id = b.series_id
       WHERE b.id = ? AND b.owner_id = ? AND b.state = 'active' AND b.deleted_at IS NULL`,
    )
    .get(bookId, ownerId);
  if (!book) throw new ApiError('not_found');
  return book;
};

const queryFor = (words: string, { title, series }: BookNames): string =>
  `${words} ${series ?? title} fan art`.replace(/\s+/g, ' ').trim().slice(0, 200);

/** The group that the facts of a card name most, such as a crew or an order. */
const groupIn = (db: Db, ownerId: Id, bookId: Id, card: Card): string | null => {
  const counted = promptContext(db, ownerId, bookId)
    .cards.filter((other) => other.kind === 'group' && other.id !== card.id)
    .map(({ name }) => ({ name, times: card.facts.filter((fact) => holdsName(fact.text, name)).length }))
    .sort((a, b) => b.times - a.times)[0];
  return counted && counted.times > 1 ? counted.name : null;
};

const cardSubject = (db: Db, ownerId: Id, card: Card): Subject => {
  const bookId = db
    .prepare<[Id], Id>('SELECT book_id FROM chapters WHERE id = ?')
    .pluck()
    .get(card.latestChapterId);
  if (!bookId) throw new ApiError('not_found');
  const names = bookNames(db, ownerId, bookId);
  const query = queryFor(card.name, names);
  const words = (...parts: (string | null)[]) => parts.filter(Boolean).join(' ').slice(0, 200);
  return {
    bookId,
    name: card.name,
    kind: card.kind,
    cardId: card.id,
    query,
    otherQueries: [
      // Most fan art of a famous character shows a later book. These words find how the reader knows them.
      ...(card.kind === 'character' && card.facts.length >= MAIN_FACTS
        ? [
            words(card.name, groupIn(db, ownerId, bookId, card), 'art'),
            words(card.name, 'portrait', names.series ?? names.title),
          ]
        : []),
      // Sites of artists want all words in the title or the tags, so fewer words find more.
      words(card.name, names.series ?? names.title),
      words(card.name, names.title, names.author, 'art'),
    ].filter((other) => other !== query),
    chapterIds: [...new Set(card.facts.map((fact) => fact.chapterId))],
    nameDeps: card.textDeps.name,
  };
};

/** A picture that a recap asked for. Its words come from the text of ticked chapters. */
export const wishSubject = (
  db: Db,
  ownerId: Id,
  recap: { id: Id; bookId: Id; chapterId: Id },
  wish: Pick<PictureWish, 'subject' | 'caption' | 'search' | 'otherSearches' | 'cardId' | 'deps'>,
): Subject => {
  const visible = visibleRow(db, ownerId, 'recap', recap.id)?.data;
  if (!visible) throw new JobError('ai_cancelled', { reason: 'cancelled' });
  const names = bookNames(db, ownerId, recap.bookId);
  return {
    bookId: recap.bookId,
    name: wish.caption,
    kind: wish.subject,
    // Also for a place that has a card: here the picture has to show what the recap tells.
    cardId: null,
    query: queryFor(wish.search, names),
    otherQueries: (wish.otherSearches ?? []).map((words) => queryFor(words, names)),
    chapterIds: [recap.chapterId],
    nameDeps: [
      ...visible.deps,
      ...wish.deps,
      // The search words come from the prompt too, which gave the card its name of that time.
      ...((wish.cardId && visibleRow(db, ownerId, 'card', wish.cardId)?.data.textDeps.name) || []),
    ],
  };
};

/** Throws not_found when the reader cannot see the target, and nothing_read for a book without a tick. */
export const subjectOf = (db: Db, ownerId: Id, target: PictureTarget): Subject => {
  if (target.type === 'card') {
    const card = visibleRow(db, ownerId, 'card', target.cardId)?.data;
    if (!card) throw new ApiError('not_found');
    return cardSubject(db, ownerId, card);
  }
  if (target.type === 'book') {
    const { bookId } = target;
    const names = bookNames(db, ownerId, bookId);
    const own = db
      .prepare<[Id, Id], Id>(
        `SELECT ch.id FROM chapters ch JOIN reads r ON r.chapter_id = ch.id AND r.owner_id = ?
         WHERE ch.book_id = ? AND ch.included = 1 ORDER BY ch.ord`,
      )
      .pluck()
      .all(ownerId, bookId);
    if (own.length === 0) throw new ApiError('nothing_read');
    return {
      bookId,
      name: `The world of ${names.title}: its main place and landscape`,
      kind: 'scene',
      cardId: null,
      query: `${names.title} ${names.author ?? ''} fan art`.replace(/\s+/g, ' '),
      // The latest chapters show where the reader is now.
      chapterIds: own.slice(-3),
      nameDeps: [],
    };
  }
  const recap = visibleRow(db, ownerId, 'recap', target.recapId)?.data;
  const block = recap?.body?.blocks.find((item) => item.id === target.blockId);
  if (!recap || block?.type !== 'picture') throw new ApiError('not_found');
  const wish = pictureWishes(db, ownerId, recap.id).find(
    (item) => item.blockId === block.id && areTicked(db, ownerId, item.deps),
  );
  return wishSubject(db, ownerId, recap, {
    subject: wish?.subject ?? 'scene',
    caption: block.caption,
    search: wish?.search ?? block.caption,
    ...(wish?.otherSearches && { otherSearches: wish.otherSearches }),
    cardId: block.cardId,
    deps: wish?.deps ?? [],
  });
};

const MAX_KNOWN_CHARS = 24_000;

export interface Known {
  /** Facts of the read chapters as `<chapter>` elements, those of the subject first when space is short. */
  text: string;
  /** By the key of a chapter in `text`: every chapter that its lines need, because of a fact or a name. */
  chapters: Map<string, Id[]>;
  /** The chapters behind the names in a text that `chapterIds` do not explain. */
  depsOfNames(text: string, chapterIds: Id[]): Id[];
}

export const inElement = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const inAttribute = (text: string): string =>
  inElement(text.replace(/\s+/g, ' ')).replaceAll('"', '&quot;');

/** What the reader knows, for a check against it. */
export const knownFacts = (db: Db, ownerId: Id, subject: Subject): Known => {
  const context: PromptContext = promptContext(db, ownerId, subject.bookId);
  const read = readChaptersOf(db, ownerId, subject.bookId);
  const isOwn = (card: Card) =>
    card.id === subject.cardId ||
    ` ${normalizeText(subject.name)} `.includes(` ${normalizeText(card.name)} `);
  const cards = [...context.cards].sort((a, b) => Number(isOwn(b)) - Number(isOwn(a)));
  const lines = new Map<Id, string[]>();
  const needed = new Map<Id, Set<Id>>();
  let room = MAX_KNOWN_CHARS;
  const add = (chapterId: Id, line: string, deps: Id[]) => {
    if (line.length > room) return;
    room -= line.length;
    lines.set(chapterId, [...(lines.get(chapterId) ?? []), inElement(line)]);
    needed.set(chapterId, new Set([...(needed.get(chapterId) ?? []), ...deps]));
  };
  // The chapters of the subject are always there, so that a picture always has a chapter to depend on.
  for (const id of subject.chapterIds) lines.set(id, []);
  for (const recap of context.recaps) {
    if (subject.chapterIds.includes(recap.chapterId) && recap.body) {
      add(recap.chapterId, recap.body.summary, recap.deps);
      // A moment is judged by what the recap tells about its chapter. All of that was checked before.
      if (subject.cardId === null) {
        for (const block of recap.body.blocks) {
          if (block.type === 'text') add(recap.chapterId, block.body.text, recap.deps);
        }
      }
    }
  }
  for (const card of cards) {
    for (const fact of card.facts) {
      add(fact.chapterId, `${card.name}: ${fact.text}`, [...fact.deps, ...card.textDeps.name]);
    }
  }
  const shown = read.filter((chapter) => lines.has(chapter.id));
  const sourcesOfNames = createNameSources(
    readChapterTexts(
      db,
      ownerId,
      read.map((chapter) => chapter.id),
    ),
    namesOfCards(context.cards),
  );
  return {
    text: shown
      .map(({ id, key, label }) => {
        const facts = (lines.get(id) ?? []).map((line) => `- ${line}`).join('\n');
        return `<chapter key="${key}" label="${label}">\n${facts}\n</chapter>`;
      })
      .join('\n'),
    chapters: new Map(shown.map(({ id, key }) => [key, [id, ...(needed.get(id) ?? [])]])),
    depsOfNames: (text, chapterIds) => [
      ...sourcesOfNames(text, chapterIds),
      ...cards.flatMap((card) => [
        ...(holdsName(text, card.name) ? card.textDeps.name : []),
        ...(card.aliases.some((alias) => holdsName(text, alias)) ? card.textDeps.aliases : []),
      ]),
    ],
  };
};

const CAPITALIZED = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu;
const SENTENCE_START = /(?:^|[.!?:]\s+)$/u;

/**
 * True when a text from the AI names something that the reader has not met. Such a name can only come from
 * what the model remembers. Words at the start of a sentence are always capitalized, so they prove nothing.
 */
export const namesSomethingUnknown = (text: string, known: string): boolean => {
  const words = new Set(normalizeText(known).split(' '));
  return [...text.matchAll(CAPITALIZED)].some(({ 0: word, index }) => {
    if (SENTENCE_START.test(text.slice(0, index))) return false;
    const plain = normalizeText(word);
    return (
      plain !== '' && !words.has(plain) && !words.has(`${plain}s`) && !words.has(plain.replace(/s$/, ''))
    );
  });
};
