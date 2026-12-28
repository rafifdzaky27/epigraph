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
import { holdsKind, holdsName } from '../db/holds-name';
import type { Db } from '../db/index';
import { type PromptContext, promptContext, readChapterTexts, visibleRow } from '../db/visible';
import { POSITION } from '../db/visible-sql';
import { JobError } from '../jobs/index';
import { asOfBook, asOfChapter } from '../pipeline/context';
import { areTicked } from '../pipeline/evidence';
import { createNameSources, namesOfCards } from '../pipeline/names';
import { type PictureWish, pictureWishes } from '../pipeline/wishes';

/** From this many facts on, the book says much about a card, and its picture matters most. */
export const MAIN_FACTS = 10;

/** Cards that stand for many. How one of them looks holds for all, and any scene can show them. */
const MANY = new Set<Card['kind']>(['group', 'creature', 'term']);
/** A card with fewer facts about looks is not enough for a drawing. */
export const ENOUGH_LOOKS = 3;

/** Something that the text says about looks and the card does not. */
export interface VisualFact {
  text: string;
  deps: Id[];
}

/** What was read in the chapters about the looks of a card, as far as `isKnown` holds for every chapter behind it. */
export const savedLooks = (db: Db, cardId: Id, isKnown: (chapterId: Id) => boolean): VisualFact[] =>
  db
    .prepare<[Id], string>(
      'SELECT facts FROM card_looks WHERE card_id = ? ORDER BY json_array_length(asked) DESC, asked',
    )
    .pluck()
    .all(cardId)
    .map((facts) => JSON.parse(facts) as VisualFact[])
    .find((facts) => facts.length > 0 && facts.every(({ deps }) => deps.every(isKnown))) ?? [];

/** Peoples, animals and the like that a text names. */
export const kindsIn = (cards: readonly Card[], text: string): Card[] =>
  cards.filter(
    (card) => MANY.has(card.kind) && [card.name, ...card.aliases].some((name) => holdsKind(text, name)),
  );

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
  /** Chapters of later books that say how a card looks. Every picture that was judged with them needs them. */
  lookDeps?: Id[];
  /** The last chapter that counts as read. Without it the reader knows all that is ticked. */
  until?: Id;
}

/** Runs `work` on what the reader knew at the time that a subject belongs to. */
export const inTimeOf = <T>(
  db: Db,
  ownerId: Id,
  { until, cardId, bookId }: Pick<Subject, 'until' | 'cardId' | 'bookId'>,
  work: () => T,
): T => {
  if (until) return asOfChapter(db, ownerId, until, work);
  // A card shows somebody as they are now. The world of a book is shown as it was then.
  return cardId === null ? asOfBook(db, ownerId, bookId, work) : work();
};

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
         CASE WHEN b.id = here.id THEN NULL ELSE coalesce(b.series_place, 0) END AS other
       FROM books here
       JOIN books b ON b.owner_id = :ownerId AND b.state = 'active' AND b.deleted_at IS NULL
         AND (b.id = here.id OR b.series_id = here.series_id)
       JOIN chapters ch ON ch.book_id = b.id AND ch.included = 1
       JOIN reads r ON r.owner_id = :ownerId AND r.chapter_id = ch.id
       WHERE here.id = :bookId AND here.owner_id = :ownerId
       ORDER BY coalesce(b.series_place, 0), ch.ord`,
    )
    .all({ ownerId, bookId })
    .map((row) => ({
      id: row.id,
      key: chapterKey(row.ord, row.other ?? undefined),
      label: row.other === null ? chapterLabel(row) : `Book ${row.other}, ${chapterLabel(row)}`,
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

/**
 * Chapters of later books than the one in which the reader met the card, with facts about how it looks. Whoever judges
 * a picture knows these facts and may not say which of them it used, so the picture always needs them.
 */
const laterLooks = (db: Db, card: Card): Id[] => {
  const facts = db
    .prepare<[string], { bookId: Id; visual: 0 | 1; chapterId: Id }>(
      `SELECT ch.book_id AS bookId, f.visual, ch.id AS chapterId FROM card_facts f
       JOIN chapters ch ON ch.id = f.chapter_id JOIN books b ON b.id = ch.book_id
       WHERE f.id IN (SELECT value FROM json_each(?)) ORDER BY ${POSITION}`,
    )
    .all(JSON.stringify(card.facts.map(({ id }) => id)));
  return facts.flatMap(({ bookId, visual, chapterId }) =>
    visual === 1 && bookId !== facts[0]?.bookId ? [chapterId] : [],
  );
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
    lookDeps: laterLooks(db, card),
  };
};

/** A picture that a recap asked for. Its words come from the text of ticked chapters. */
export const wishSubject = (
  db: Db,
  ownerId: Id,
  recap: { id: Id; bookId: Id; chapterId: Id },
  wish: Wish,
): Subject => ({
  ...asOfChapter(db, ownerId, recap.chapterId, () => subjectOfWish(db, ownerId, recap, wish)),
  until: recap.chapterId,
});

type Wish = Pick<PictureWish, 'subject' | 'caption' | 'search' | 'otherSearches' | 'cardId' | 'deps'>;

const subjectOfWish = (
  db: Db,
  ownerId: Id,
  recap: { id: Id; bookId: Id; chapterId: Id },
  wish: Wish,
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
    // The block can carry the words of the picture that stands there now, and that one may be the wrong moment.
    caption: wish?.caption ?? block.caption,
    search: wish?.search ?? block.caption,
    ...(wish?.otherSearches && { otherSearches: wish.otherSearches }),
    cardId: block.cardId,
    deps: wish?.deps ?? [],
  });
};

/** The words with which a picture of a recap is ordered. They were checked together with the recap. */
export const momentOf = (db: Db, ownerId: Id, target: PictureTarget): string | null =>
  (target.type === 'recap_block' &&
    pictureWishes(db, ownerId, target.recapId).find(({ blockId }) => blockId === target.blockId)?.drawing) ||
  null;

/** Characters for the subject itself, and for everybody else. The whole book would cost ten times as much. */
const ROOM_FOR_SUBJECT = 8_000;
const ROOM_FOR_OTHERS = 3_000;
const ROOM_FOR_CUSTOMS = 3_000;

export interface Known {
  /** Facts that matter for the subject as `<chapter>` elements, and the names of everything the reader has met. */
  text: string;
  /** All that the reader knows, for `namesSomethingUnknown`. It is not in the prompt. */
  words: string;
  /** By the key of a chapter in `text`: every chapter that its facts need, because of a fact or a name. */
  chapters: Map<string, Id[]>;
  /** Every chapter behind `text`, also behind the names alone. All must be ticked when it is sent. */
  chapterIds: Id[];
  /** The chapters behind the names in a text that `chapterIds` do not explain. */
  depsOfNames(text: string, chapterIds: Id[]): Id[];
}

export const inElement = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const inAttribute = (text: string): string =>
  inElement(text.replace(/\s+/g, ' ')).replaceAll('"', '&quot;');

/**
 * What the reader knows, for a check against it: the facts of the subject, of the cards that those name, and how
 * the main characters look, so that one is not taken for another. Of all others only the names.
 */
export const knownFacts = (
  db: Db,
  ownerId: Id,
  subject: Subject,
  /** Adds how whole peoples and ranks look and dress, which no fact about a single person repeats. */
  { withCustoms = false } = {},
): Known => inTimeOf(db, ownerId, subject, () => collectFacts(db, ownerId, subject, withCustoms));

const collectFacts = (db: Db, ownerId: Id, subject: Subject, withCustoms: boolean): Known => {
  const context: PromptContext = promptContext(db, ownerId, subject.bookId);
  const read = readChaptersOf(db, ownerId, subject.bookId);
  const place = new Map(read.map(({ id }, index) => [id, index]));
  const lines = new Map<Id, string[]>();
  const needed = new Map<Id, Set<Id>>();
  const sent = new Set<Id>();
  let room = ROOM_FOR_SUBJECT;
  const add = (chapterId: Id, line: string, deps: Id[]) => {
    if (line.length > room) return;
    room -= line.length;
    lines.set(chapterId, [...(lines.get(chapterId) ?? []), inElement(line)]);
    needed.set(chapterId, new Set([...(needed.get(chapterId) ?? []), ...deps]));
    for (const id of [chapterId, ...deps]) sent.add(id);
  };
  const addFacts = (card: Card, facts: Card['facts']) => {
    for (const fact of facts) {
      add(fact.chapterId, `${card.name}: ${fact.text}`, [...fact.deps, ...card.textDeps.name]);
    }
  };
  // The chapters of the subject are always there, so that a picture always has a chapter to depend on.
  for (const id of subject.chapterIds) lines.set(id, []);

  const recapTexts = context.recaps.flatMap(({ chapterId, body, deps }) => {
    if (!subject.chapterIds.includes(chapterId) || !body) return [];
    const blocks = body.blocks.flatMap((block) => (block.type === 'text' ? [block.body.text] : []));
    return [body.summary, ...blocks].map((text) => ({ chapterId, text, deps }));
  });
  // A moment is judged by what the recap tells about its chapter. All of that was checked before.
  if (subject.cardId === null) for (const { chapterId, text, deps } of recapTexts) add(chapterId, text, deps);

  const looks = new Set(
    db.prepare<[Id], Id>('SELECT id FROM card_facts WHERE owner_id = ? AND visual = 1').pluck().all(ownerId),
  );
  const looksFirst = (facts: Card['facts']) =>
    [...facts].sort((a, b) => Number(looks.has(b.id)) - Number(looks.has(a.id)));
  const addSummary = (card: Card) => {
    if (card.kind !== 'character' || !card.summary) return;
    const chapterId = card.textDeps.summary.findLast((id) => place.has(id)) ?? card.facts[0]?.chapterId;
    if (chapterId) add(chapterId, `${card.name}: ${card.summary}`, card.textDeps.summary);
  };
  const looksOf = (card: Card) => card.facts.filter(({ id }) => looks.has(id));
  /** For a small part the summary is often the only place that tells how somebody looks. */
  const addSummaryForLooks = (card: Card) => {
    if (looksOf(card).length === 0) addSummary(card);
  };
  const isOwn = (card: Card) => card.id === subject.cardId || holdsName(subject.name, card.name);
  const own = context.cards.filter(isOwn);
  for (const card of own) {
    addSummaryForLooks(card);
    addFacts(card, looksFirst(card.facts));
  }
  // How a whole people looks is often told only about one of them, whose text names the people.
  const groups = own
    .filter(({ kind }) => kind === 'group')
    .flatMap(({ name, aliases }) => [name, ...aliases]);
  const members = context.cards.filter((card) => {
    if (card.kind !== 'character' || isOwn(card) || looksOf(card).length === 0) return false;
    const texts = [card.summary ?? '', ...card.facts.map(({ text }) => text)];
    return groups.some((name) => texts.some((text) => holdsName(text, name)));
  });
  for (const card of members) {
    addSummary(card);
    addFacts(card, looksOf(card).slice(0, 3));
  }

  room = ROOM_FOR_OTHERS;
  const others = context.cards.filter((card) => !isOwn(card) && !members.includes(card));
  const told = [...lines.values()].flat().join(' ');
  const kinds = new Set(kindsIn(others, told));
  const related = others.filter((card) => kinds.has(card) || holdsName(told, card.name));
  // A picture must not need a chapter after its own.
  const last = Math.max(-1, ...subject.chapterIds.map((id) => place.get(id) ?? -1));
  for (const card of related) {
    if (!MANY.has(card.kind) || looksOf(card).length >= ENOUGH_LOOKS) continue;
    const isKnown = (id: Id) => (place.get(id) ?? Number.POSITIVE_INFINITY) <= last;
    for (const { text, deps } of savedLooks(db, card.id, isKnown).slice(0, 3)) {
      if (deps[0]) add(deps[0], `${card.name}: ${text}`, [...deps, ...card.textDeps.name]);
    }
  }
  for (const card of others) {
    if (card.kind !== 'character' || card.facts.length < MAIN_FACTS) continue;
    addFacts(card, looksOf(card).slice(0, 4));
  }
  for (const card of related) {
    addSummaryForLooks(card);
    const isMain = card.kind === 'character' && card.facts.length >= MAIN_FACTS;
    addFacts(card, isMain ? [] : looksFirst(card.facts).slice(0, 3));
  }

  if (withCustoms) {
    room = ROOM_FOR_CUSTOMS;
    for (const card of others) {
      if ((card.kind !== 'group' && card.kind !== 'term') || related.includes(card)) continue;
      addFacts(card, looksOf(card));
    }
    // A related card gave its first three facts above.
    for (const card of related) {
      if (card.kind !== 'group' && card.kind !== 'term') continue;
      const rest = looksFirst(card.facts).slice(3);
      addFacts(
        card,
        rest.filter((fact) => looks.has(fact.id)),
      );
    }
  }

  // A name tells no story, but without it a picture of a known friend looks like a spoiler.
  const names = new Map<Id, string[]>();
  for (const card of context.cards) {
    const [first] = [...card.facts].sort(
      (a, b) => (place.get(a.chapterId) ?? 0) - (place.get(b.chapterId) ?? 0),
    );
    if (!first) continue;
    const text = [card.name, ...card.aliases].map(inElement).join(' = ');
    names.set(first.chapterId, [...(names.get(first.chapterId) ?? []), text]);
    for (const id of [first.chapterId, ...card.textDeps.name, ...card.textDeps.aliases]) sent.add(id);
  }

  const shown = read.filter(({ id }) => lines.has(id) || names.has(id));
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
        const met = names.get(id);
        const facts = [...(lines.get(id) ?? []), ...(met ? [`Names: ${met.join('; ')}`] : [])];
        return `<chapter key="${key}" label="${label}">\n${facts.map((line) => `- ${line}`).join('\n')}\n</chapter>`;
      })
      .join('\n'),
    words: [
      ...recapTexts.map(({ text }) => text),
      ...context.cards.flatMap((card) => [card.name, ...card.aliases, ...card.facts.map(({ text }) => text)]),
    ].join(' '),
    chapters: new Map(shown.map(({ id, key }) => [key, [id, ...(needed.get(id) ?? [])]])),
    chapterIds: [...sent],
    depsOfNames: (text, chapterIds) => [
      ...sourcesOfNames(text, chapterIds),
      ...context.cards.flatMap((card) => [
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
