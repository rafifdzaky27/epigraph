import { type AiMention, chapterLabel, type Id, normalizeText } from '@epigraph/shared';
import type { Db } from '../db/index';
import { type PromptContext, promptContext, type VisibleChapter } from '../db/visible';
import type { ReadScope } from './evidence';
import { type KnownName, namesOfCards } from './names';
import { attribute, plain } from './text';

/** Newest facts and clues matter most. Older ones are covered by the summary of the card. */
const MAX_FACTS = 12;
const MAX_CLUES = 6;
const MAX_EARLIER_RECAPS = 3;

/** Ids by prompt key ("card-1") and by every normalized name or question the reader knows. */
export interface KnownRefs {
  cards: ReadonlyMap<string, Id>;
  mysteries: ReadonlyMap<string, Id>;
}

export interface Knowledge {
  /** The `<known>` part of the prompt. Empty when nothing is known yet. */
  text: string;
  refs: KnownRefs;
  /** The names of the cards, with the chapter each card began in. */
  names: KnownName[];
  /** Every chapter the knowledge comes from. */
  chapterIds: Id[];
}

export const lookUp = (map: ReadonlyMap<string, Id>, ref: string): Id | null =>
  map.get(ref.trim()) ?? map.get(normalizeText(ref)) ?? null;

export const lookUpMention = (refs: KnownRefs, { kind, ref }: AiMention): Id | null =>
  lookUp(kind === 'card' ? refs.cards : refs.mysteries, ref);

/**
 * Runs `work` on what the reader could see with only these chapters ticked, and without what they opened
 * although a check held it back. The other ticks are taken away, the normal visibility rules run, and the
 * change is rolled back. Nothing else can run in between, because SQLite calls are synchronous here.
 */
export const withOnly = <T>(
  db: Db,
  ownerId: Id,
  chapterIds: Id[],
  work: () => T,
  { keepsRevealed = false } = {},
): T => {
  db.exec('SAVEPOINT only');
  try {
    db.prepare(
      `DELETE FROM reads WHERE owner_id = ? AND chapter_id NOT IN (SELECT value FROM json_each(?))
         AND chapter_id IN (SELECT id FROM chapters WHERE included = 1)`,
    ).run(ownerId, JSON.stringify(chapterIds));
    for (const table of keepsRevealed ? [] : ['recaps', 'images']) {
      db.prepare(`UPDATE ${table} SET user_revealed_at = NULL WHERE owner_id = ?`).run(ownerId);
    }
    return work();
  } finally {
    db.exec('ROLLBACK TO only');
    db.exec('RELEASE only');
  }
};

/**
 * What the reader knew at the end of this book: later books of the series count as not read. A recap of book 1 can
 * still get pictures while the reader is in book 3, and must not show what somebody looks like by then.
 */
export const asOfBook = <T>(db: Db, ownerId: Id, bookId: Id, work: () => T): T => {
  const known = db
    .prepare<{ ownerId: Id; bookId: Id }, Id>(
      `SELECT r.chapter_id FROM reads r JOIN chapters ch ON ch.id = r.chapter_id
       JOIN books b ON b.id = ch.book_id JOIN books here ON here.id = :bookId
       WHERE r.owner_id = :ownerId
         AND (b.id = here.id OR (b.series_id = here.series_id AND b.series_place < here.series_place))`,
    )
    .pluck()
    .all({ ownerId, bookId });
  return withOnly(db, ownerId, known, work, { keepsRevealed: true });
};

/**
 * What the reader knew right after this chapter, for a picture that stands beside its recap or shows somebody whom
 * they meet there. With more, the picture would stay hidden from a reader who has only come so far.
 */
export const asOfChapter = <T>(db: Db, ownerId: Id, chapterId: Id, work: () => T): T => {
  const known = db
    .prepare<{ ownerId: Id; chapterId: Id }, Id>(
      `SELECT r.chapter_id FROM reads r JOIN chapters ch ON ch.id = r.chapter_id
       JOIN books b ON b.id = ch.book_id
       JOIN chapters last ON last.id = :chapterId JOIN books here ON here.id = last.book_id
       WHERE r.owner_id = :ownerId AND ((b.id = here.id AND ch.ord <= last.ord)
         OR (b.series_id = here.series_id AND b.series_place < here.series_place))`,
    )
    .pluck()
    .all({ ownerId, chapterId });
  return withOnly(db, ownerId, known, work, { keepsRevealed: true });
};

/**
 * What the reader could see right after this chapter. When a skipped chapter is ticked late, knowledge from
 * later chapters must not flow into its recap. Names and texts of the reader are left out too: they may hold
 * guesses, and a name would come back as one that the book uses.
 */
export const contextAsOf = (db: Db, scope: ReadScope): PromptContext =>
  withOnly(db, scope.ownerId, [...scope.chapters.values()], () => {
    db.prepare('UPDATE cards SET user_name = NULL, user_aliases = NULL WHERE owner_id = ?').run(
      scope.ownerId,
    );
    db.prepare("DELETE FROM card_summaries WHERE owner_id = ? AND origin = 'user'").run(scope.ownerId);
    return promptContext(db, scope.ownerId, scope.bookId);
  });

/** Writes the visible knowledge for a prompt. Only cards that the chapter seems to name get their details. */
export const describeKnowledge = (
  context: PromptContext,
  scope: ReadScope,
  /** Null for a review of everything: then all cards get their details, with all their facts. */
  chapter: VisibleChapter | null,
): Knowledge => {
  const cards = new Map<string, Id>();
  const mysteries = new Map<string, Id>();
  const cardKeys = new Map<Id, string>();
  const keys = new Map([...scope.chapters].map(([key, id]) => [id, key]));
  const order = new Map([...scope.chapters.values()].map((id, index) => [id, index]));
  const lines: string[] = [];

  const words = new Set(normalizeText(chapter?.text ?? '').split(' '));
  const named = (names: string[]) =>
    chapter === null ||
    names.some((name) =>
      normalizeText(name)
        .split(' ')
        .some((word) => word.length > 2 && word !== 'the' && words.has(word)),
    );
  // Cards of earlier books in a series, so that the prompt does not grow with every book.
  const isHere = (facts: { chapterId: Id }[]) =>
    facts.some(({ chapterId }) => /^ch-/.test(keys.get(chapterId) ?? ''));
  const detailed = new Set<Id>();
  context.cards.forEach((card, index) => {
    const key = `card-${index + 1}`;
    cards.set(key, card.id);
    cardKeys.set(card.id, key);
    if (named([card.name, ...card.aliases])) detailed.add(card.id);
  });
  // A name wins over an alias of another card, and of two cards with one name the older one, as in `publish`.
  for (const card of [...context.cards].reverse()) cards.set(normalizeText(card.name), card.id);
  for (const card of context.cards) {
    for (const alias of card.aliases) {
      if (!cards.has(normalizeText(alias))) cards.set(normalizeText(alias), card.id);
    }
  }

  for (const card of context.cards) {
    const aliases = card.aliases.length > 0 ? ` aliases="${attribute(card.aliases.join('; '))}"` : '';
    const head = `<card key="${cardKeys.get(card.id)}" kind="${card.kind}" name="${attribute(card.name)}"${aliases}`;
    if (!detailed.has(card.id)) {
      lines.push(`${head} />`);
      continue;
    }
    lines.push(`${head}>`);
    if (card.summary) lines.push(plain(card.summary));
    for (const fact of card.facts.slice(chapter || !isHere(card.facts) ? -MAX_FACTS : 0)) {
      const quote = fact.quote ? ` quote="${attribute(fact.quote)}"` : '';
      lines.push(`<fact chapter="${keys.get(fact.chapterId)}"${quote}>${plain(fact.text)}</fact>`);
    }
    lines.push('</card>');
  }
  for (const tie of context.relationships) {
    if (!detailed.has(tie.fromCardId) && !detailed.has(tie.toCardId)) continue;
    const [from, to] = [cardKeys.get(tie.fromCardId), cardKeys.get(tie.toCardId)];
    if (!from || !to) continue;
    lines.push(
      `<relationship from="${from}" type="${tie.type}" to="${to}" chapter="${keys.get(tie.chapterId)}">${plain(tie.label)}</relationship>`,
    );
  }
  context.mysteries.forEach((mystery, index) => {
    const key = `mystery-${index + 1}`;
    mysteries.set(key, mystery.id);
    mysteries.set(normalizeText(mystery.question), mystery.id);
    if (mystery.status !== 'open') return;
    const by = mystery.origin === 'user' ? ' by="reader"' : '';
    lines.push(`<mystery key="${key}" question="${attribute(mystery.question)}"${by}>`);
    for (const clue of mystery.clues.filter((clue) => clue.origin === 'ai').slice(-MAX_CLUES)) {
      lines.push(`<clue chapter="${keys.get(clue.chapterId)}">${plain(clue.text)}</clue>`);
    }
    lines.push('</mystery>');
  });
  const earlier = context.recaps
    .filter((recap) => recap.body && order.has(recap.chapterId) && recap.chapterId !== scope.chapterId)
    .sort((a, b) => (order.get(a.chapterId) ?? 0) - (order.get(b.chapterId) ?? 0))
    .slice(-MAX_EARLIER_RECAPS);
  for (const recap of earlier) {
    lines.push(
      `<earlier chapter="${keys.get(recap.chapterId)}">${plain(recap.body?.summary ?? '')}</earlier>`,
    );
  }

  // A recap can also have given a card nothing but another name, which has no chapter of its own here.
  const chapterIds = new Set([
    ...context.recaps.map((recap) => recap.chapterId),
    ...context.cards.flatMap((card) => card.facts.flatMap((fact) => fact.deps)),
    ...context.relationships.flatMap((tie) => tie.deps),
    ...context.mysteries.flatMap((mystery) => [
      ...mystery.deps,
      ...mystery.clues.flatMap((clue) => clue.deps),
    ]),
    ...earlier.flatMap((recap) => recap.deps),
  ]);
  return {
    text: lines.length > 0 ? `<known>\n${lines.join('\n')}\n</known>` : '',
    refs: { cards, mysteries },
    names: namesOfCards(context.cards),
    chapterIds: [...chapterIds],
  };
};

/** Two books have a "Chapter 1", so a chapter of an earlier book is named with its book. */
export const chapterTag = (key: string, chapter: VisibleChapter, text = chapter.text): string => {
  const book = chapter.seriesNumber === null ? '' : `Book ${chapter.seriesNumber}, `;
  const title = chapter.title ? ` title="${attribute(chapter.title)}"` : '';
  return `<chapter key="${key}" label="${book}${chapterLabel(chapter)}"${title}>\n${plain(text)}\n</chapter>`;
};
