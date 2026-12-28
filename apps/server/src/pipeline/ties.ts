import { chapterLabel, type Id, type RelationshipType } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { setDeps } from '../db/visible';
import { aiJobError, JobError, type JobHandler, leaveRoomThisWeek } from '../jobs/index';
import type { Services } from '../services';
import { auditContent } from './audit';
import { contextAsOf, describeKnowledge } from './context';
import { areTicked, createEvidence, readScope } from './evidence';
import { capitalWords, createKnownWords } from './names';
import { readUpTo, tieText } from './text';

/** After the look at the whole book, and before old recaps are written again. */
const AFTER_REVIEW = 800_001;
const DAY_MS = 24 * 60 * 60_000;

const tieKey = (tieId: Id): string => `tie:${tieId}`;

interface Tie {
  id: Id;
  from: Id;
  to: Id;
  type: RelationshipType;
  label: string;
  quote: string | null;
  chapterId: Id;
}

/**
 * Queues a check for every tie that waits for chapters after the one that states it. The look at the whole book
 * makes such ties, because it saw everything. Each is checked once. Call it at the start and after that look.
 */
export const planTies = ({ db, jobs }: Pick<Services, 'db' | 'jobs'>): void => {
  const ties = db
    .prepare<[], { id: Id; ownerId: Id; bookId: Id }>(
      `SELECT t.id, t.owner_id AS ownerId, ch.book_id AS bookId FROM relationships t
       JOIN chapters ch ON ch.id = t.chapter_id
       JOIN books b ON b.id = ch.book_id AND b.state = 'active' AND b.deleted_at IS NULL
       WHERE t.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM deps d JOIN chapters x ON x.id = d.chapter_id JOIN books xb ON xb.id = x.book_id
           WHERE d.entity = 'relationship' AND d.entity_id = t.id
             AND ((x.book_id = ch.book_id AND x.ord > ch.ord) OR xb.series_place > b.series_place))
         AND NOT EXISTS (
           SELECT 1 FROM jobs j WHERE j.owner_id = t.owner_id AND j.dedupe_key = 'tie:' || t.id
             AND j.state = 'done')`,
    )
    .all();
  for (const { id, ownerId, bookId } of ties) {
    jobs.enqueue(ownerId, {
      kind: 'recap',
      bookId,
      targetId: id,
      ord: AFTER_REVIEW,
      dedupeKey: tieKey(id),
    });
  }
};

export const isTie = (db: Db, id: Id): boolean =>
  db.prepare<[Id]>('SELECT 1 FROM relationships WHERE id = ?').get(id) !== undefined;

/**
 * Finds out whether a tie may already be shown at the first chapter where the reader has met both. The audit
 * judges it with the text and the knowledge of that moment only. "His father" can need a later chapter that says
 * who that is, and then the tie stays as it is: hidden until everything it was made from is read.
 */
export const settleTie: JobHandler = async ({ ownerId, targetId, signal }, services) => {
  const { db, events } = services;
  const tie = db
    .prepare<[Id | null, Id], Tie>(
      `SELECT id, from_card_id AS "from", to_card_id AS "to", type, label, quote, chapter_id AS chapterId
       FROM relationships WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`,
    )
    .get(targetId, ownerId);
  if (!tie) return;
  const needed = db
    .prepare<[Id], Id>(
      `SELECT ch.id FROM deps d JOIN chapters ch ON ch.id = d.chapter_id JOIN books b ON b.id = ch.book_id
       WHERE d.entity = 'relationship' AND d.entity_id = ? ORDER BY b.series_place, ch.ord`,
    )
    .pluck()
    .all(tie.id);
  // A reader who went back would make a chapter seem unknown that is only not ticked now.
  if (!areTicked(db, ownerId, needed)) {
    throw new JobError('ai_cancelled', { waitUntil: new Date(Date.now() + DAY_MS).toISOString() });
  }

  /** What the reader knew right after this chapter, when both people had appeared by then. */
  const momentAt = (chapterId: Id) => {
    const scope = readScope(db, ownerId, chapterId);
    if (!scope) return null;
    const context = contextAsOf(db, scope);
    const from = context.cards.find((card) => card.id === tie.from);
    const to = context.cards.find((card) => card.id === tie.to);
    return from && to ? { scope, context, from, to } : null;
  };
  // Whoever is known stays known, so the first such chapter can be found by halving.
  let [low, high] = [Math.max(0, needed.indexOf(tie.chapterId)), needed.length - 1];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (momentAt(needed[middle] as Id)) high = middle;
    else low = middle + 1;
  }
  const chapterId = needed[low];
  const moment = chapterId && low < needed.length - 1 ? momentAt(chapterId) : null;
  if (!moment) return;

  const { scope, context, from, to } = moment;
  const { chapter } = createEvidence(db, scope);
  const known = describeKnowledge(context, scope, chapter).text;
  const text = `${tieText(from.name, tie.type, to.name)} (${tie.label})`;
  // The label was written with later chapters at hand, so a name in it may be one that is not known yet.
  const { has } = createKnownWords([known, chapter.text]);
  if (capitalWords(text).some(({ word }) => !has(word))) return;
  leaveRoomThisWeek(services, { extra: true });
  const audit = await auditContent(services, {
    ownerId,
    bookId: scope.bookId,
    chapterIds: [chapter.id, tie.chapterId],
    readerIsAt: readUpTo(chapterLabel(chapter), scope.skipped),
    items: [{ key: 'tie', text, quotes: tie.quote ? [tie.quote] : [] }],
    known,
    signal,
  });
  if (!audit.ok) throw aiJobError(audit);
  if (audit.data.items.length > 0) return;

  const rev = transact(db, () => {
    const next = nextRev(db, ownerId);
    // Everything the check was given, so that the tie never shows on less.
    setDeps(db, 'relationship', tie.id, scope.chapters.values());
    db.prepare('UPDATE relationships SET rev = ? WHERE id = ?').run(next, tie.id);
    return next;
  });
  events.publish(ownerId, { type: 'sync', rev });
};
