import {
  type AiCardUpdate,
  type AiMention,
  type AiQuote,
  type AiRecap,
  type AiRecapParts,
  type AiText,
  type Block,
  type CardKind,
  type Id,
  MAX_RECAP_VISUALS,
  type MarkRequest,
  markText,
  newId,
  normalizeText,
  now,
  RECAP_VERSION,
  RecapBody,
  type RichText,
  resolveDiagram,
  type Source,
  type TextBlock,
  uniqueSources,
  wholeSentences,
} from '@epigraph/shared';
import { AI_LOGIC, modeOf } from '../ai-modes';
import { type Db, nextRev, transact } from '../db/index';
import { setDeps, touchChapterDependents } from '../db/visible';
import { POSITION } from '../db/visible-sql';
import { JobError } from '../jobs/index';
import { recapPicturesOrd } from '../pictures/card-wishes';
import type { Services } from '../services';
import { MAX_CLUE } from './clue-quotes';
import { type KnownRefs, lookUp } from './context';
import { areTicked, createEvidence, type Evidence, readScope } from './evidence';
import { diagramTexts } from './items';
import { createNameSources, type KnownName } from './names';
import { planReview } from './review-plan';
import { planStories } from './story-plan';
import { captionFrom, clip } from './text';
import type { PictureWish } from './wishes';

export interface RecapDraft {
  ownerId: Id;
  bookId: Id;
  chapterId: Id;
  /** After the quote check and the audit. Only what is left here is stored. */
  output: AiRecap;
  /** Cards and mysteries by the keys, names and questions that the prompt used. */
  refs: KnownRefs;
  /** Names of the cards in the prompt. A text that uses one depends on the chapter that first prints it. */
  names: KnownName[];
  /** Chapters of the knowledge in the prompt. New card summaries can repeat it, so they depend on them. */
  contextChapterIds: Id[];
  held: boolean;
}

const MAX_SUMMARY = 600;
const MAX_TITLE = 120;
const MAX_DRAWING = 700;
const MAX_OTHER_SEARCHES = 2;

/**
 * Stores everything one chapter produced in one transaction: recap, names, facts, summaries, relationships,
 * mysteries, clues, proposed answers and all their dependencies. A new card or mystery with the name of an
 * existing one becomes that one, also when the existing one is hidden from the reader, but never when that
 * would tell the reader that two names belong together. Columns that start with user_ are never written here. A
 * chapter that already has a recap is left as it is.
 */
export const publishRecap = (services: Services, draft: RecapDraft): { recapId: Id } => {
  const { ownerId, chapterId } = draft;
  const isAhead = services.shownDb !== undefined && !areTicked(services.shownDb, ownerId, [chapterId]);
  const { recapId, rev } = transact(services.db, () => store(services, draft, isAhead));
  if (rev !== null) {
    // What is prepared counts from its tick on.
    if (!isAhead) {
      planReview(services, draft.ownerId, draft.bookId);
      planStories(services, draft.ownerId);
    }
    services.events.publish(draft.ownerId, { type: 'sync', rev });
    services.jobs.wake();
  }
  return { recapId };
};

/** Every text of a recap that can hold a name. */
const textsOf = (body: RecapBody): string[] => [
  body.summary,
  ...body.blocks.flatMap((block) =>
    block.type === 'text'
      ? [block.title ?? '', block.body.text]
      : block.type === 'diagram'
        ? [block.caption, ...diagramTexts(block.diagram)]
        : [],
  ),
  ...(body.explained ?? []).flatMap((item) => [item.title ?? '', item.body.text]),
  ...body.missed.map((item) => item.body.text),
  ...body.scenes.flatMap((scene) => [scene.title, scene.body.text]),
  ...body.suggestedQuestions,
];

const ordOf = (db: Db, chapterId: Id): number =>
  db.prepare<[Id], number>('SELECT ord FROM chapters WHERE id = ?').pluck().get(chapterId) ?? 0;

const citedBy = (body: RecapBody): Id[] =>
  [
    ...body.blocks.flatMap((block) => (block.type === 'picture' ? [] : block.sources)),
    ...[...(body.explained ?? []), ...body.missed, ...body.scenes].flatMap((item) => item.sources),
  ].map((source) => source.chapterId);

/** Everything of the wishes that the image search or the image service gets to see. */
const wordsOf = (wishes: PictureWish[]): string[] =>
  wishes.flatMap((wish) => [wish.caption, wish.search, ...(wish.otherSearches ?? []), wish.drawing ?? '']);

/** Turns the explained parts of the AI output into stored blocks and picture wishes. */
const createParts = ({
  output,
  markOf,
  cardOf,
  evidence,
  depsFor,
  seen,
}: {
  output: AiRecapParts;
  markOf: (mention: AiMention) => MarkRequest[];
  cardOf: (ref: string) => Id | null;
  evidence: Evidence;
  depsFor: (texts: string[]) => Set<Id>;
  seen: Set<string>;
}) => {
  const sourcesOf = (quotes: AiQuote[]): Source[] =>
    uniqueSources(quotes.map(evidence.source).filter((source) => source !== null));
  const rich = (item: AiText): { body: RichText; sources: Source[] } => ({
    body: markText(item.text.trim(), item.mentions.flatMap(markOf), seen),
    sources: sourcesOf(item.quotes),
  });
  // An earlier chapter can be unticked at the last moment. Then its quotes have no source any more.
  const supported = <T extends AiText>(items: T[]) =>
    items.filter((item) => item.text.trim() !== '' && sourcesOf(item.quotes).length > 0);
  const titled = (item: AiText & { title: string }): TextBlock => {
    const title = clip(item.title, MAX_TITLE);
    return { type: 'text', id: newId(), ...(title && { title }), ...rich(item) };
  };

  const wishes: PictureWish[] = [];
  let visuals = 0;
  const blocks = supported(output.points).flatMap((point): Block[] => {
    const text = titled(point);
    const { visual } = point;
    if (!visual || visuals >= MAX_RECAP_VISUALS) return [text];
    if (visual.type === 'picture') {
      visuals += 1;
      // A face explains nothing about a moment. Whoever is in it, the search is for the moment.
      const isScene = visual.subject === 'character' || visual.subject === 'scene';
      const wish = {
        blockId: newId(),
        afterBlockId: text.id,
        subject: isScene ? ('scene' as const) : visual.subject,
        cardId: isScene || visual.card === null ? null : cardOf(visual.card),
        caption: captionFrom(visual.caption),
        search: visual.search,
        otherSearches: visual.otherSearches.slice(0, MAX_OTHER_SEARCHES),
        drawing: clip(visual.drawing, MAX_DRAWING),
        deps: [],
      };
      wishes.push({ ...wish, deps: [...depsFor(wordsOf([wish]))] });
      return [text];
    }
    const resolved = resolveDiagram(visual.diagram, { card: cardOf, source: evidence.source });
    if (!resolved) return [text];
    visuals += 1;
    return [text, { type: 'diagram', id: newId(), caption: captionFrom(visual.caption), ...resolved }];
  });
  return { rich, supported, blocks, explained: supported(output.explained).map(titled), wishes };
};

const store = (
  { db, jobs }: Services,
  draft: RecapDraft,
  isAhead: boolean,
): { recapId: Id; rev: number | null } => {
  const { ownerId, bookId, chapterId, output, refs } = draft;
  const existing = db
    .prepare<[Id, Id], Id>('SELECT id FROM recaps WHERE chapter_id = ? AND owner_id = ?')
    .pluck()
    .get(chapterId, ownerId);
  if (existing) return { recapId: existing, rev: null };

  const scope = readScope(db, ownerId, chapterId);
  if (!scope) throw new JobError('ai_cancelled', { reason: 'cancelled' });
  if (!areTicked(db, ownerId, draft.contextChapterIds)) {
    throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
  }
  const evidence = createEvidence(db, scope);
  const inScope = JSON.stringify([...scope.chapters.values()]);
  const sourcesOfNames = createNameSources(evidence.chapters(), draft.names);
  /** The quoted chapters, this one, and those that the names in the texts come from. */
  const depsFor = (texts: string[], quoted: Id[] = []): Set<Id> => {
    const chapters = new Set([chapterId, ...quoted]);
    for (const text of texts) for (const id of sourcesOfNames(text, chapters)) chapters.add(id);
    return chapters;
  };
  const rev = nextRev(db, ownerId);
  const at = now();
  const recapId = newId();
  /** Cards and mysteries belong to the series, or to the book when it has none. */
  const home = { ownerId, seriesId: scope.seriesId, bookId: scope.seriesId ? null : bookId };
  const inHome = 'owner_id = :ownerId AND series_id IS :seriesId AND book_id IS :bookId';

  // Cards

  const cardByName = new Map<string, Id>();
  const cardOf = (ref: string): Id | null => cardByName.get(normalizeText(ref)) ?? lookUp(refs.cards, ref);

  /**
   * The names that lead to a card, from what the book gave it. What the reader calls it can be a guess. A main
   * name comes before an alias, an older card first.
   */
  const allNames = db
    .prepare<
      typeof home & { inScope: string },
      { cardId: Id; kind: CardKind; name: string; role: 'name' | 'alias'; open: 0 | 1 }
    >(
      `SELECT cards.id AS cardId, cards.kind, names.name, names.role,
              EXISTS (SELECT 1 FROM deps d WHERE d.entity = 'card_name' AND d.entity_id = names.id)
              AND NOT EXISTS (
                SELECT 1 FROM deps d WHERE d.entity = 'card_name' AND d.entity_id = names.id
                  AND d.chapter_id NOT IN (SELECT value FROM json_each(:inScope))
              ) AS open
       FROM card_names names
       JOIN (SELECT * FROM cards WHERE ${inHome} AND deleted_at IS NULL) cards ON cards.id = names.card_id
       ORDER BY names.role = 'alias', cards.id`,
    )
    .all({ ...home, inScope });
  const mainNames = new Map<Id, Set<string>>();
  for (const { cardId, name, role } of allNames) {
    if (role === 'name') {
      mainNames.set(cardId, (mainNames.get(cardId) ?? new Set()).add(normalizeText(name)));
    }
  }
  const nameIndex = new Map<string, Id>();
  for (const { cardId, kind, name, role, open } of allNames) {
    // Two names of one card can be the secret of a chapter that is hidden or comes later. So such a name counts
    // only when the card never had another main name. A card too many is joined by a later `same_as`.
    if (!open && (role === 'alias' || mainNames.get(cardId)?.size !== 1)) continue;
    const key = `${kind} ${normalizeText(name)}`;
    if (!nameIndex.has(key)) nameIndex.set(key, cardId);
  }

  const insertName = db.prepare(
    'INSERT INTO card_names (id, owner_id, card_id, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const addName = (cardId: Id, name: string, role: 'name' | 'alias') => {
    const id = newId();
    insertName.run(id, ownerId, cardId, name, role, at);
    setDeps(db, 'card_name', id, depsFor([name]));
  };

  const cardFor = (update: AiCardUpdate): Id | null => {
    const known =
      (update.ref === null ? null : lookUp(refs.cards, update.ref)) ??
      nameIndex.get(`${update.kind} ${normalizeText(update.name)}`);
    if (known) return known;
    // A card shows at least one fact, so a new one cannot start without.
    if (update.facts.length === 0) return null;
    const id = newId();
    db.prepare(
      `INSERT INTO cards (id, owner_id, series_id, book_id, kind, rev, created_at)
       VALUES (:id, :ownerId, :seriesId, :bookId, :kind, :rev, :at)`,
    ).run({ ...home, id, kind: update.kind, rev, at });
    nameIndex.set(`${update.kind} ${normalizeText(update.name)}`, id);
    return id;
  };

  const cardIds: Id[] = [];
  for (const update of output.cards) {
    const name = update.name.trim();
    if (normalizeText(name) === '') continue;
    const cardId = cardFor(update);
    if (!cardId) continue;
    cardIds.push(cardId);
    for (const label of [name, ...update.aliases.map((alias) => alias.name), update.ref ?? '']) {
      if (normalizeText(label) !== '') cardByName.set(normalizeText(label), cardId);
    }
    // Repeated for every chapter: a fact must never be visible without a name.
    addName(cardId, name, 'name');
    for (const alias of update.aliases) addName(cardId, alias.name.trim(), 'alias');
    for (const fact of update.facts) {
      const id = newId();
      db.prepare(
        `INSERT INTO card_facts (id, owner_id, card_id, chapter_id, text, quote, visual, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, ownerId, cardId, chapterId, fact.text, evidence.here(fact.quote), fact.visual ? 1 : 0, at);
      setDeps(db, 'card_fact', id, depsFor([fact.text]));
    }
    if (update.summary.trim() !== '') {
      const id = newId();
      db.prepare(
        'INSERT INTO card_summaries (id, owner_id, card_id, text, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(id, ownerId, cardId, update.summary.trim(), at);
      setDeps(db, 'card_summary', id, depsFor([update.summary], draft.contextChapterIds));
    }
  }

  // Relationships

  for (const tie of output.relationships) {
    const [from, to] = [cardOf(tie.from), cardOf(tie.to)];
    if (!from || !to || from === to) continue;
    // One from a later chapter does not count. It is hidden again when only that chapter is unticked.
    const known = db
      .prepare<[Id, Id, Id, string, string], string>(
        `SELECT r.label FROM relationships r JOIN chapters ch ON ch.id = r.chapter_id
         JOIN books b ON b.id = ch.book_id
         WHERE r.owner_id = ? AND r.from_card_id = ? AND r.to_card_id = ? AND r.type = ?
           AND r.deleted_at IS NULL AND r.chapter_id IN (SELECT value FROM json_each(?))
         ORDER BY ${POSITION} DESC, r.created_at DESC LIMIT 1`,
      )
      .pluck()
      .get(ownerId, from, to, tie.type, inScope);
    const label = clip(tie.label, 60) || tie.type.replace('_', ' ');
    // A family stays as it is, and another word for it is no news. Other ties change: a new row then says how.
    const lasts = ['parent', 'sibling', 'spouse', 'relative', 'same_as'].includes(tie.type);
    if (known !== undefined && (lasts || normalizeText(known) === normalizeText(label))) continue;
    const id = newId();
    db.prepare(
      `INSERT INTO relationships (id, owner_id, series_id, book_id, from_card_id, to_card_id, type, label,
                                  chapter_id, quote, rev, created_at)
       VALUES (:id, :ownerId, :seriesId, :bookId, :from, :to, :type, :label, :chapterId, :quote, :rev, :at)`,
    ).run({
      ...home,
      id,
      from,
      to,
      type: tie.type,
      label,
      chapterId,
      quote: evidence.here(tie.quote),
      rev,
      at,
    });
    setDeps(db, 'relationship', id, depsFor([label]));
  }

  // Mysteries

  const mysteryByQuestion = new Map<string, Id>();
  const mysteryOf = (ref: string): Id | null =>
    mysteryByQuestion.get(normalizeText(ref)) ?? lookUp(refs.mysteries, ref);
  /** Hidden and deleted ones too: a mystery that the reader deleted must not come back. */
  const allMysteries = db
    .prepare<typeof home & { inScope: string }, { id: Id; question: string; deleted: 0 | 1; open: 0 | 1 }>(
      `SELECT id, question, deleted_at IS NOT NULL AS deleted,
              origin = 'user' OR (
                EXISTS (SELECT 1 FROM deps d WHERE d.entity = 'mystery' AND d.entity_id = mysteries.id)
                AND NOT EXISTS (
                  SELECT 1 FROM deps d WHERE d.entity = 'mystery' AND d.entity_id = mysteries.id
                    AND d.chapter_id NOT IN (SELECT value FROM json_each(:inScope))
                )
              ) AS open
       FROM mysteries WHERE ${inHome} ORDER BY id`,
    )
    .all({ ...home, inScope });

  const mysteryIds: Id[] = [];
  for (const update of output.mysteries) {
    const question = update.question.trim();
    if (normalizeText(question) === '') continue;
    const byRef = update.ref === null ? null : mysteryOf(update.ref);
    const known = allMysteries.find((row) =>
      byRef ? row.id === byRef : normalizeText(row.question) === normalizeText(question),
    );
    if (known?.deleted) continue;
    const id = known?.id ?? byRef ?? newId();
    if (known) {
      db.prepare('UPDATE mysteries SET rev = ? WHERE id = ?').run(rev, id);
      // The same question was asked in a chapter that is hidden or comes later. This one asks it as well.
      if (!known.open) setDeps(db, 'mystery', id, depsFor([known.question]));
    } else if (!byRef) {
      db.prepare(
        `INSERT INTO mysteries (id, owner_id, series_id, book_id, question, origin, rev, created_at)
         VALUES (:id, :ownerId, :seriesId, :bookId, :question, 'ai', :rev, :at)`,
      ).run({ ...home, id, question, rev, at });
      setDeps(db, 'mystery', id, depsFor([question]));
    }
    mysteryIds.push(id);
    mysteryByQuestion.set(normalizeText(question), id);
    for (const ref of update.cards) {
      const cardId = cardOf(ref);
      if (!cardId) continue;
      db.prepare(
        `INSERT INTO mystery_cards (mystery_id, card_id, chapter_id) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET chapter_id = excluded.chapter_id
         WHERE chapter_id NOT IN (SELECT value FROM json_each(?))`,
      ).run(id, cardId, chapterId, inScope);
    }
    for (const clue of update.clues) {
      const quote = evidence.here(clue.quote);
      const clueId = newId();
      db.prepare(
        `INSERT INTO clues (id, owner_id, mystery_id, chapter_id, text, quote, origin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ai', ?)`,
      ).run(
        clueId,
        ownerId,
        id,
        chapterId,
        clue.text,
        quote && wholeSentences(evidence.chapter.text, quote, MAX_CLUE),
        at,
      );
      setDeps(db, 'clue', clueId, depsFor([clue.text]));
    }
  }

  const sourcesOf = (quotes: AiQuote[]): Source[] =>
    uniqueSources(quotes.map(evidence.source).filter((source) => source !== null));

  for (const proposal of output.proposedAnswers) {
    const mysteryId = mysteryOf(proposal.mystery);
    const text = proposal.answer.trim();
    const sources = sourcesOf(proposal.quotes);
    if (!mysteryId || text === '' || sources.length === 0) continue;
    // Also when the reader rejected it. The same answer is not offered twice. One that only a later chapter gave does
    // not count, because it is hidden without that chapter.
    const given = db
      .prepare<[Id, Id, string], string>(
        `SELECT x.text FROM mystery_answers x WHERE x.mystery_id = ? AND x.owner_id = ?
           AND (x.user_state = 'rejected' OR NOT EXISTS (
             SELECT 1 FROM deps d WHERE d.entity = 'mystery_answer' AND d.entity_id = x.id
               AND d.chapter_id NOT IN (SELECT value FROM json_each(?))))`,
      )
      .pluck()
      .all(mysteryId, ownerId, inScope);
    if (given.some((answer) => normalizeText(answer) === normalizeText(text))) continue;
    const id = newId();
    db.prepare(
      `INSERT INTO mystery_answers (id, owner_id, mystery_id, text, sources, user_state, created_at)
       VALUES (?, ?, ?, ?, ?, 'proposed', ?)`,
    ).run(id, ownerId, mysteryId, text, JSON.stringify(sources), at);
    const quoted = sources.map((source) => source.chapterId);
    setDeps(db, 'mystery_answer', id, depsFor([text], quoted));
    db.prepare('UPDATE mysteries SET rev = ? WHERE id = ?').run(rev, mysteryId);
  }

  // Recap

  const seen = new Set<string>();
  const markOf = ({ phrase, kind, ref }: AiMention): MarkRequest[] => {
    const targetId = kind === 'card' ? cardOf(ref) : mysteryOf(ref);
    return targetId ? [{ phrase, target: kind, targetId }] : [];
  };
  const { rich, supported, blocks, explained, wishes } = createParts({
    output,
    markOf,
    cardOf,
    evidence,
    depsFor,
    seen,
  });
  if (blocks.length === 0) throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });

  const body = RecapBody.parse({
    // Without a wish no picture ever comes, so such a recap counts as outdated and its parts are written once more.
    version: wishes.length > 0 ? RECAP_VERSION : RECAP_VERSION - 1,
    summary: clip(output.summary, MAX_SUMMARY),
    blocks,
    explained,
    missed: supported(output.missed).map((item) => ({ type: 'text', id: newId(), ...rich(item) })),
    scenes: supported(output.scenes).map((scene) => ({
      id: newId(),
      title: clip(scene.title, 120) || 'Scene',
      ...rich(scene),
    })),
    cardIds: [...new Set(cardIds)],
    mysteryIds: [...new Set(mysteryIds)],
    suggestedQuestions: output.suggestedQuestions
      .map((question) => question.trim())
      .filter((question) => question !== '' && question.length <= 200)
      .slice(0, 5),
    doubtfulPictures: 0,
  } satisfies RecapBody);
  const cited = citedBy(body);

  db.prepare(
    `INSERT INTO recaps (id, owner_id, book_id, chapter_id, body, held, pictures_state, wishes, rev, created_at,
                         ai_mode, ai_logic, ahead)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    recapId,
    ownerId,
    bookId,
    chapterId,
    JSON.stringify(body),
    draft.held ? 1 : 0,
    'searching',
    JSON.stringify(wishes),
    rev,
    at,
    modeOf(db, bookId),
    AI_LOGIC,
    isAhead ? 1 : 0,
  );
  setDeps(db, 'recap', recapId, depsFor([...textsOf(body), ...wordsOf(wishes)], cited));
  db.prepare('UPDATE chapters SET recap_state = ?, recap_error = NULL, rev = ? WHERE id = ?').run(
    draft.held ? 'held' : 'ready',
    rev,
    chapterId,
  );
  // New rows can make a hidden card visible, and with it older relationships and mysteries.
  touchChapterDependents(db, ownerId, [chapterId], rev);
  // Also without a wish: the job looks for illustrations of the chapter and pictures of its cards.
  jobs.enqueue(ownerId, {
    kind: 'recap_pictures',
    bookId,
    chapterId,
    targetId: recapId,
    ord: recapPicturesOrd(ordOf(db, chapterId)),
    dedupeKey: `recap_pictures:${recapId}`,
    isLast: isAhead,
  });
  return { recapId, rev };
};

export type RecapPartsDraft = Pick<
  RecapDraft,
  'ownerId' | 'bookId' | 'chapterId' | 'refs' | 'names' | 'contextChapterIds'
> & { recapId: Id; output: AiRecapParts };

/**
 * Puts newly written parts into an older recap and searches its pictures again. Its summary, details, cards and
 * mysteries stay. Does nothing when the recap is gone or was written again already.
 */
export const publishRecapParts = (services: Services, draft: RecapPartsDraft): void => {
  const { db, events, jobs } = services;
  const { ownerId, bookId, chapterId, recapId, refs } = draft;
  const rev = transact(db, () => {
    const stored = db
      .prepare<[Id, Id], string>('SELECT body FROM recaps WHERE id = ? AND owner_id = ? AND held = 0')
      .pluck()
      .get(recapId, ownerId);
    const old = stored && (JSON.parse(stored) as RecapBody);
    if (!old || (old.version ?? 1) >= RECAP_VERSION) return null;
    const scope = readScope(db, ownerId, chapterId);
    if (!scope || !areTicked(db, ownerId, draft.contextChapterIds)) {
      throw new JobError('ai_cancelled', { reason: 'cancelled', retry: scope !== null });
    }
    const evidence = createEvidence(db, scope);
    const sourcesOfNames = createNameSources(evidence.chapters(), draft.names);
    const depsFor = (texts: string[], quoted: Id[] = []): Set<Id> => {
      const chapters = new Set([chapterId, ...quoted]);
      for (const text of texts) for (const id of sourcesOfNames(text, chapters)) chapters.add(id);
      return chapters;
    };
    const cardOf = (ref: string) => lookUp(refs.cards, ref);
    const seen = new Set<string>();
    const { blocks, explained, wishes } = createParts({
      output: draft.output,
      markOf: ({ phrase, kind, ref }) => {
        const targetId = kind === 'card' ? cardOf(ref) : lookUp(refs.mysteries, ref);
        return targetId ? [{ phrase, target: kind, targetId }] : [];
      },
      cardOf,
      evidence,
      depsFor,
      seen,
    });
    if (blocks.length === 0) throw new JobError('ai_bad_output', { reason: 'bad_output' });
    const body = RecapBody.parse({
      ...old,
      version: RECAP_VERSION,
      blocks,
      explained,
      doubtfulPictures: 0,
    } satisfies RecapBody);
    const next = nextRev(db, ownerId);
    db.prepare(
      "UPDATE recaps SET body = ?, wishes = ?, pictures_state = 'searching', rev = ? WHERE id = ?",
    ).run(JSON.stringify(body), JSON.stringify(wishes), next, recapId);
    setDeps(db, 'recap', recapId, depsFor([...textsOf(body), ...wordsOf(wishes)], citedBy(body)));
    jobs.enqueue(ownerId, {
      kind: 'recap_pictures',
      bookId,
      chapterId,
      targetId: recapId,
      ord: recapPicturesOrd(ordOf(db, chapterId)),
      dedupeKey: `recap_pictures:${recapId}`,
    });
    return next;
  });
  if (rev === null) return;
  events.publish(ownerId, { type: 'sync', rev });
  jobs.wake();
};
