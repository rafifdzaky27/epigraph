import {
  AiReview,
  type AiReview as AiReviewType,
  AiTerms,
  type Card,
  chapterLabel,
  type Id,
  newId,
  normalizeText,
  now,
  type Source,
  sureNames,
  uniqueSources,
} from '@epigraph/shared';
import { holdsName } from '../db/holds-name';
import { nextRev, transact } from '../db/index';
import { type PromptContext, setDeps } from '../db/visible';
import { aiJobError, JobError, type JobHandler } from '../jobs/index';
import { cardJobKey, mainCardsFirst } from '../pictures/card-wishes';
import { type AuditItem, auditContent } from './audit';
import { contextAsOf, describeKnowledge, lookUp } from './context';
import { areTicked, createEvidence, type Evidence, type ReadScope, readScope } from './evidence';
import { capitalWords, createKnownWords, createNameSources } from './names';
import { frequentWords, type Passage, termPassages, tiePassages } from './passages';
import { REVIEW_SYSTEM, TERMS_SYSTEM } from './prompts/review';
import { attribute, clip, plain, readUpTo, tieText } from './text';

const TIMEOUT_MS = 12 * 60_000;
const MAX_TERMS = 16;
/** From this many facts on, a card always gets a text about the whole of it. */
const FACTS_TO_REWRITE = 3;
/** Ties that say the same in both directions. */
const MUTUAL = new Set(['sibling', 'spouse', 'relative', 'ally', 'enemy', 'same_as']);
/** Two people are at most one of these to each other. */
const CLOSE_FAMILY = new Set(['parent', 'sibling', 'spouse']);

/** `from`: every chapter whose text the AI got for this word. */
type NewTerm = AiTerms['cards'][number] & { from: Id[] };

interface Findings {
  cards: AiReviewType['cards'];
  relationships: AiReviewType['relationships'];
  answers: AiReviewType['answers'];
  duplicates: AiReviewType['duplicates'];
  terms: NewTerm[];
}

const passageLines = (passages: Passage[], keys: ReadonlyMap<Id, string>): string =>
  passages.map(({ chapterId, text }) => `<p chapter="${keys.get(chapterId)}">${plain(text)}</p>`).join('\n');

/** The statements of a review by the keys that the audit answers with. */
const itemsOf = (found: Findings, nameOf: (ref: string) => string): AuditItem[] => [
  ...found.cards.map(({ ref, summary }, i) => ({
    key: `cards.${i}`,
    text: `${nameOf(ref)}: ${summary}`,
    quotes: [],
  })),
  ...found.relationships.map(({ from, to, type, label, quote }, i) => ({
    key: `relationships.${i}`,
    text: `${tieText(nameOf(from), type, nameOf(to))} (${label})`,
    quotes: [quote],
  })),
  ...found.answers.map(({ mystery, answer, quotes }, i) => ({
    key: `answers.${i}`,
    text: `${nameOf(mystery)} Answer: ${answer}`,
    quotes: quotes.map(({ quote }) => quote),
  })),
  ...found.terms.map(({ name, summary, facts }, i) => ({
    key: `terms.${i}`,
    text: `${name}: ${summary} ${facts.map(({ text }) => text).join(' ')}`,
    quotes: facts.map(({ quote }) => quote),
  })),
];

/** Leaves out what has no real quote. Everything that is kept has the words of the book. */
const withProof = (found: Findings, evidence: Evidence): Findings => ({
  ...found,
  relationships: found.relationships.flatMap((tie) => {
    const checked = evidence.checked(tie);
    return checked ? [{ ...tie, ...checked }] : [];
  }),
  answers: found.answers.flatMap((answer) => {
    const quotes = answer.quotes.map(evidence.checked).filter((quote) => quote !== null);
    return quotes.length > 0 ? [{ ...answer, quotes }] : [];
  }),
  terms: found.terms.flatMap((term) => {
    const facts = term.facts.flatMap((fact) => {
      const checked = evidence.checked(fact);
      return checked && fact.text.trim() !== '' ? [{ ...fact, ...checked }] : [];
    });
    return facts.length > 0 && normalizeText(term.name) !== '' ? [{ ...term, facts }] : [];
  }),
});

const without = (found: Findings, flagged: ReadonlySet<string>): Findings => {
  const keep =
    (list: string) =>
    (_: unknown, i: number): boolean =>
      !flagged.has(`${list}.${i}`);
  return {
    cards: found.cards.filter(keep('cards')),
    relationships: found.relationships.filter(keep('relationships')),
    answers: found.answers.filter(keep('answers')),
    terms: found.terms.filter(keep('terms')),
    duplicates: found.duplicates,
  };
};

const lastTicked = (db: Parameters<typeof readScope>[0], ownerId: Id, bookId: Id): Id | undefined =>
  db
    .prepare<[Id, Id], Id>(
      `SELECT c.id FROM chapters c JOIN reads r ON r.chapter_id = c.id AND r.owner_id = c.owner_id
       WHERE c.owner_id = ? AND c.book_id = ? AND c.included = 1 ORDER BY c.ord DESC LIMIT 1`,
    )
    .pluck()
    .get(ownerId, bookId);

/**
 * Looks at all cards of a book together. A recap sees one chapter, so ties said in passing, words that the
 * whole world uses and "who is this again" get lost. Every statement needs a quote from a ticked chapter and
 * passes the audit, like those of a recap.
 */
export const runReview: JobHandler = async ({ ownerId, bookId, signal }, services) => {
  const { db, engine, events } = services;
  const chapterId = bookId && lastTicked(db, ownerId, bookId);
  const scope = chapterId && readScope(db, ownerId, chapterId);
  if (!bookId || !scope) return;
  const context = contextAsOf(db, scope);
  if (context.cards.length === 0) return;
  const knowledge = describeKnowledge(context, scope, null);
  const evidence = createEvidence(db, scope);
  const chapters = evidence.chapters();
  const keys = new Map([...scope.chapters].map(([key, id]) => [id, key]));
  const requireTicks = () => {
    if (areTicked(db, ownerId, [...scope.chapters.values()])) return;
    throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
  };
  const position = readUpTo(chapterLabel(evidence.chapter), scope.skipped);
  const reader = `The reader has read up to and including ${position}.`;

  const ties = passageLines(tiePassages(chapters, context.cards), keys);
  const words = frequentWords(chapters, context.cards);
  // The list is made here, because the AI skips most of them when it has to find them itself.
  const rewrite = context.cards.flatMap((card, index) =>
    card.kind !== 'term' && card.facts.length >= FACTS_TO_REWRITE
      ? [`<card key="card-${index + 1}" name="${attribute(card.name)}" />`]
      : [],
  );
  const review = await engine.run({
    task: 'review',
    subject: scope.key,
    system: REVIEW_SYSTEM,
    prompt: [
      knowledge.text,
      `<passages>\n${ties}\n</passages>`,
      `<words>${words.join(', ')}</words>`,
      `<rewrite>\n${rewrite.join('\n')}\n</rewrite>`,
      reader,
    ].join('\n\n'),
    schema: AiReview,
    tier: 'main',
    timeoutMs: TIMEOUT_MS,
    signal,
  });
  if (!review.ok) throw aiJobError(review);

  const known = new Set(context.cards.flatMap((card) => [card.name, ...card.aliases].map(normalizeText)));
  const wanted = [...new Set(review.data.terms.map((term) => term.trim()))]
    .filter((term) => !known.has(normalizeText(term)))
    .slice(0, MAX_TERMS)
    .map((term) => ({ term, passages: termPassages(chapters, term) }))
    .filter(({ passages }) => passages.length > 0);
  const explained = wanted
    .map(({ term, passages }) => `<word name="${attribute(term)}">\n${passageLines(passages, keys)}\n</word>`)
    .join('\n');
  let terms: NewTerm[] = [];
  if (wanted.length > 0) {
    requireTicks();
    const written = await engine.run({
      task: 'terms',
      subject: scope.key,
      system: TERMS_SYSTEM,
      prompt: `<words>\n${explained}\n</words>\n\n${reader}`,
      schema: AiTerms,
      tier: 'main',
      timeoutMs: TIMEOUT_MS,
      signal,
    });
    if (!written.ok) throw aiJobError(written);
    const passagesOf = (name: string) =>
      wanted.find(({ term }) => normalizeText(term) === normalizeText(name))?.passages ??
      wanted.flatMap(({ passages }) => passages);
    terms = written.data.cards.map((card) => ({
      ...card,
      from: [...new Set(passagesOf(card.name).map(({ chapterId }) => chapterId))],
    }));
  }

  requireTicks();
  const cards = new Map(context.cards.map((card) => [card.id, card]));
  const cardOf = (ref: string): Card | undefined => cards.get(lookUp(knowledge.refs.cards, ref) ?? '');
  const questions = new Map(context.mysteries.map((mystery) => [mystery.id, mystery.question]));
  const nameOf = (ref: string) =>
    cardOf(ref)?.name ?? questions.get(lookUp(knowledge.refs.mysteries, ref) ?? '') ?? ref;
  const proven = withProof({ ...review.data, terms }, evidence);
  const items = itemsOf(proven, nameOf);
  if (items.length === 0 && proven.duplicates.length === 0) return;
  const supplied = `${knowledge.text}\n\n<passages>\n${ties}\n${explained}\n</passages>`;
  const audit =
    items.length === 0
      ? null
      : await auditContent(services, {
          ownerId,
          bookId,
          chapterIds: [],
          readerIsAt: position,
          items,
          known: supplied,
          signal,
        });
  if (audit && !audit.ok) throw aiJobError(audit);
  const wrong = audit?.data.items.map(({ key }) => key) ?? [];
  // A name that was in none of the prompts can only come from what the model remembers.
  const { has } = createKnownWords([supplied, words.join(' ')]);
  const strange = items.filter(({ text }) =>
    capitalWords(text).some(({ word, opens }) => !opens && !has(word)),
  );
  const flagged = new Set([...wrong, ...strange.map(({ key }) => key)]);
  requireTicks();

  const { rev, added } = transact(db, () =>
    store(services, { scope, context, evidence, knowledge, found: without(proven, flagged) }),
  );
  for (const { cardId, from } of added) {
    services.jobs.enqueue(ownerId, {
      kind: 'recap_pictures',
      bookId,
      chapterId: from,
      targetId: cardId,
      dedupeKey: cardJobKey(cardId),
    });
  }
  mainCardsFirst(db);
  events.publish(ownerId, { type: 'sync', rev });
};

interface Draft {
  scope: ReadScope;
  context: PromptContext;
  evidence: Evidence;
  knowledge: ReturnType<typeof describeKnowledge>;
  found: Findings;
}

const store = (
  { db }: Parameters<JobHandler>[1],
  { scope, context, evidence, knowledge, found }: Draft,
): { rev: number; added: { cardId: Id; from: Id }[] } => {
  const { ownerId } = scope;
  const rev = nextRev(db, ownerId);
  const at = now();
  const home = { ownerId, seriesId: scope.seriesId, bookId: scope.seriesId ? null : scope.bookId };
  const sourcesOfNames = createNameSources(evidence.chapters(), knowledge.names);
  /** The given chapters, and those that the names in the texts come from. */
  const depsFor = (texts: string[], given: Id[]): Set<Id> => {
    const chapters = new Set(given);
    for (const text of texts) for (const id of sourcesOfNames(text, chapters)) chapters.add(id);
    return chapters;
  };
  const cards = new Map(context.cards.map((card) => [card.id, card]));
  const cardOf = (ref: string): Card | undefined => cards.get(lookUp(knowledge.refs.cards, ref) ?? '');
  const mysteryOf = (ref: string) => {
    const id = lookUp(knowledge.refs.mysteries, ref);
    return context.mysteries.find((mystery) => mystery.id === id);
  };
  /** The AI saw every chapter in scope, so what it concludes needs them all. */
  const all = [...scope.chapters.values()];
  const touchCard = db.prepare('UPDATE cards SET rev = ? WHERE id = ?');
  const insertName = db.prepare(
    'INSERT INTO card_names (id, owner_id, card_id, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const addName = (cardId: Id, name: string, deps: Iterable<Id>) => {
    const id = newId();
    insertName.run(id, ownerId, cardId, name, 'name', at);
    setDeps(db, 'card_name', id, deps);
  };
  const addSummary = (cardId: Id, text: string, given: Id[]) => {
    const id = newId();
    db.prepare(
      'INSERT INTO card_summaries (id, owner_id, card_id, text, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, ownerId, cardId, text, at);
    setDeps(db, 'card_summary', id, depsFor([text], given));
  };

  for (const { ref, summary, name } of found.cards) {
    const card = cardOf(ref);
    if (!card || summary.trim() === '') continue;
    addSummary(card.id, summary.trim(), all);
    const better = [card.name, ...card.aliases].find(
      (own) => name && normalizeText(own) === normalizeText(name),
    );
    if (better && better !== card.name) addName(card.id, better, all);
    touchCard.run(rev, card.id);
  }

  const pair = (from: Id, type: string, to: Id) =>
    `${type} ${(MUTUAL.has(type) ? [from, to].sort() : [from, to]).join(' ')}`;
  const drawn = new Set(context.relationships.map((tie) => pair(tie.fromCardId, tie.type, tie.toCardId)));
  const removed = new Set(
    db
      .prepare<[Id], [Id, string, Id]>(
        'SELECT from_card_id, type, to_card_id FROM relationships WHERE owner_id = ? AND deleted_at IS NOT NULL',
      )
      .raw()
      .all(ownerId)
      .map(([from, type, to]) => pair(from, type, to)),
  );
  for (const tie of found.relationships) {
    const [from, to] = [cardOf(tie.from), cardOf(tie.to)];
    const chapterId = scope.chapters.get(tie.chapter);
    if (!from || !to || from.id === to.id || !chapterId) continue;
    const key = pair(from.id, tie.type, to.id);
    if (drawn.has(key) || removed.has(key)) continue;
    drawn.add(key);
    const id = newId();
    const label = clip(tie.label, 60) || tie.type.replace('_', ' ');
    db.prepare(
      `INSERT INTO relationships (id, owner_id, series_id, book_id, from_card_id, to_card_id, type, label,
                                  chapter_id, quote, rev, created_at)
       VALUES (:id, :ownerId, :seriesId, :bookId, :from, :to, :type, :label, :chapterId, :quote, :rev, :at)`,
    ).run({
      ...home,
      id,
      from: from.id,
      to: to.id,
      type: tie.type,
      label,
      chapterId,
      quote: tie.quote,
      rev,
      at,
    });
    // A quote with both names stands on its own. For "his son" another chapter may have said who that is.
    const names = [from, to].every((card) => sureNames(card).some((name) => holdsName(tie.quote, name)));
    setDeps(db, 'relationship', id, names ? depsFor([label], [chapterId]) : all);
  }

  // An early guess of a narrator ("perhaps his sister") gives way to what a later chapter says. A tie from an earlier
  // book stays stored: devices show the later one, and it comes back when the reader starts that book again.
  const placeOf = new Map(all.map((id, i) => [id, i]));
  const ownBook = new Set([...scope.chapters].flatMap(([key, id]) => (/^ch-/.test(key) ? [id] : [])));
  const family = context.relationships.filter((tie) => CLOSE_FAMILY.has(tie.type));
  const isSamePair = (a: (typeof family)[number], b: (typeof family)[number]) =>
    [a.fromCardId, a.toCardId].sort().join() === [b.fromCardId, b.toCardId].sort().join();
  for (const tie of family) {
    const isOutdated = family.some(
      (other) =>
        other.type !== tie.type &&
        isSamePair(tie, other) &&
        (placeOf.get(other.chapterId) ?? 0) > (placeOf.get(tie.chapterId) ?? 0),
    );
    if (!isOutdated || !ownBook.has(tie.chapterId)) continue;
    db.prepare('UPDATE relationships SET deleted_at = ?, rev = ? WHERE id = ?').run(at, rev, tie.id);
  }

  const taken = new Set(
    db
      .prepare<typeof home, string>(
        `SELECT n.name FROM card_names n JOIN cards c ON c.id = n.card_id
         WHERE c.owner_id = :ownerId AND c.series_id IS :seriesId AND c.book_id IS :bookId`,
      )
      .pluck()
      .all(home)
      .map(normalizeText),
  );
  const added: { cardId: Id; from: Id }[] = [];
  for (const term of found.terms) {
    const name = term.name.trim();
    if (taken.has(normalizeText(name))) continue;
    taken.add(normalizeText(name));
    const cardId = newId();
    db.prepare(
      `INSERT INTO cards (id, owner_id, series_id, book_id, kind, rev, created_at)
       VALUES (:id, :ownerId, :seriesId, :bookId, :kind, :rev, :at)`,
    ).run({ ...home, id: cardId, kind: term.kind, rev, at });
    const from = new Set<Id>();
    for (const fact of term.facts) {
      const chapterId = scope.chapters.get(fact.chapter);
      if (!chapterId) continue;
      const id = newId();
      db.prepare(
        `INSERT INTO card_facts (id, owner_id, card_id, chapter_id, text, quote, visual, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, ownerId, cardId, chapterId, fact.text.trim(), fact.quote, fact.visual ? 1 : 0, at);
      setDeps(db, 'card_fact', id, depsFor([fact.text], [chapterId, ...term.from]));
      // A fact must never be visible without a name.
      if (!from.has(chapterId)) addName(cardId, name, [chapterId]);
      from.add(chapterId);
    }
    addSummary(cardId, term.summary.trim() || (term.facts[0]?.text ?? name), [...from, ...term.from]);
    const [first] = from;
    if (first && term.kind !== 'term') added.push({ cardId, from: first });
  }

  for (const { mystery: ref, answer, quotes } of found.answers) {
    const mystery = mysteryOf(ref);
    const text = answer.trim();
    const sources: Source[] = uniqueSources(quotes.map(evidence.source).filter((source) => source !== null));
    if (mystery?.status !== 'open' || text === '' || sources.length === 0) continue;
    const given = db
      .prepare<[Id], number>('SELECT count(*) FROM mystery_answers WHERE mystery_id = ?')
      .pluck()
      .get(mystery.id);
    // The reader has an offer already, or said no to one.
    if (given) continue;
    const id = newId();
    db.prepare(
      `INSERT INTO mystery_answers (id, owner_id, mystery_id, text, sources, user_state, created_at)
       VALUES (?, ?, ?, ?, ?, 'proposed', ?)`,
    ).run(id, ownerId, mystery.id, text, JSON.stringify(sources), at);
    setDeps(db, 'mystery_answer', id, all);
    db.prepare('UPDATE mysteries SET rev = ? WHERE id = ?').run(rev, mystery.id);
  }

  const dropped = new Set<Id>();
  const place = new Map(all.map((id, i) => [id, i]));
  const lastPlace = (mystery: ReturnType<typeof mysteryOf>) =>
    Math.max(-1, ...(mystery?.deps ?? []).map((id) => place.get(id) ?? all.length));
  for (const { keep: keepRef, drop: dropRef } of found.duplicates) {
    const pairOf = [mysteryOf(keepRef), mysteryOf(dropRef)];
    // The one that the reader met first stays, so that unticking a chapter never hides both.
    const [keep, drop] = pairOf.sort((a, b) => lastPlace(a) - lastPlace(b));
    if (!keep || !drop || keep.id === drop.id || dropped.has(keep.id) || dropped.has(drop.id)) continue;
    const isThere = db.prepare<[Id], number>('SELECT 1 FROM mysteries WHERE id = ? AND deleted_at IS NULL');
    // Only what no person has touched, and both may be gone since the AI saw them.
    if (!isThere.get(keep.id) || !isThere.get(drop.id)) continue;
    const mine = db
      .prepare<[Id], number>(
        `SELECT 1 FROM mysteries m WHERE m.id = ? AND (m.origin = 'user' OR m.user_status IS NOT NULL
           OR m.user_answer IS NOT NULL OR m.user_theory IS NOT NULL
           OR EXISTS (SELECT 1 FROM mystery_answers a WHERE a.mystery_id = m.id AND a.user_state <> 'proposed')
           OR EXISTS (SELECT 1 FROM clues c WHERE c.mystery_id = m.id AND c.origin = 'user')
           OR EXISTS (SELECT 1 FROM notes n WHERE n.target_id = m.id AND n.deleted_at IS NULL))`,
      )
      .get(drop.id);
    if (mine) continue;
    dropped.add(drop.id);
    db.prepare('UPDATE clues SET mystery_id = ? WHERE mystery_id = ?').run(keep.id, drop.id);
    db.prepare('UPDATE mystery_answers SET mystery_id = ? WHERE mystery_id = ?').run(keep.id, drop.id);
    db.prepare(
      `INSERT OR IGNORE INTO mystery_cards (mystery_id, card_id, chapter_id)
       SELECT ?, card_id, chapter_id FROM mystery_cards WHERE mystery_id = ?`,
    ).run(keep.id, drop.id);
    db.prepare('UPDATE questions SET mystery_id = ? WHERE mystery_id = ?').run(keep.id, drop.id);
    db.prepare('UPDATE mysteries SET deleted_at = ?, rev = ? WHERE id = ?').run(at, rev, drop.id);
    db.prepare('UPDATE mysteries SET rev = ? WHERE id = ?').run(rev, keep.id);
  }
  return { rev, added };
};
