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
import type { Db } from '../db/index';
import { type PromptContext, promptContext, visibleRow } from '../db/visible';
import { pictureWishes } from '../pipeline/wishes';

/** What a picture should show. Built from visible rows only. */
export interface Subject {
  bookId: Id;
  /** For the check and the search, for example the name of a card or the caption of a recap picture. */
  name: string;
  kind: CardKind | PictureSubject;
  cardId: Id | null;
  /** Words for the web search. */
  query: string;
  /** Ticked chapters that the subject comes from, in reading order. Never empty. */
  chapterIds: Id[];
}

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

const cardSubject = (db: Db, ownerId: Id, card: Card): Subject => {
  const bookId = db
    .prepare<[Id], Id>('SELECT book_id FROM chapters WHERE id = ?')
    .pluck()
    .get(card.latestChapterId);
  if (!bookId) throw new ApiError('not_found');
  return {
    bookId,
    name: card.name,
    kind: card.kind,
    cardId: card.id,
    query: queryFor(card.name, bookNames(db, ownerId, bookId)),
    chapterIds: [...new Set(card.facts.map((fact) => fact.chapterId))],
  };
};

/** A picture that a recap asked for. Its words come from the text of ticked chapters. */
export const wishSubject = (
  db: Db,
  ownerId: Id,
  recap: { bookId: Id; chapterId: Id },
  wish: { subject: PictureSubject; caption: string; search: string; cardId: Id | null },
): Subject => ({
  bookId: recap.bookId,
  name: wish.caption,
  kind: wish.subject,
  cardId: wish.cardId,
  query: queryFor(wish.search, bookNames(db, ownerId, recap.bookId)),
  chapterIds: [recap.chapterId],
});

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
    };
  }
  const recap = visibleRow(db, ownerId, 'recap', target.recapId)?.data;
  const block = recap?.body?.blocks.find((item) => item.id === target.blockId);
  if (!recap || block?.type !== 'picture') throw new ApiError('not_found');
  const wish = pictureWishes(db, ownerId, recap.id).find((item) => item.blockId === block.id);
  return wishSubject(db, ownerId, recap, {
    subject: wish?.subject ?? 'scene',
    caption: block.caption,
    search: wish?.search ?? block.caption,
    cardId: block.cardId,
  });
};

const MAX_KNOWN_CHARS = 24_000;

export interface Known {
  /** Facts of the read chapters as `<chapter>` elements, those of the subject first when space is short. */
  text: string;
  /** The chapters in `text` by the key it uses. */
  chapters: Map<string, Id>;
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
  let room = MAX_KNOWN_CHARS;
  const add = (chapterId: Id, line: string) => {
    if (line.length > room) return;
    room -= line.length;
    lines.set(chapterId, [...(lines.get(chapterId) ?? []), inElement(line)]);
  };
  // The chapters of the subject are always there, so that a picture always has a chapter to depend on.
  for (const id of subject.chapterIds) lines.set(id, []);
  for (const recap of context.recaps) {
    if (subject.chapterIds.includes(recap.chapterId) && recap.body) add(recap.chapterId, recap.body.summary);
  }
  for (const card of cards) {
    for (const fact of card.facts) add(fact.chapterId, `${card.name}: ${fact.text}`);
  }
  const shown = read.filter((chapter) => lines.has(chapter.id));
  return {
    text: shown
      .map(({ id, key, label }) => {
        const facts = (lines.get(id) ?? []).map((line) => `- ${line}`).join('\n');
        return `<chapter key="${key}" label="${label}">\n${facts}\n</chapter>`;
      })
      .join('\n'),
    chapters: new Map(shown.map(({ id, key }) => [key, id])),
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
