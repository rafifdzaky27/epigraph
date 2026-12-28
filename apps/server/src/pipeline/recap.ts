import { AiQuote, AiRecap, AiRecapParts, ApiError, chapterLabel, type Id } from '@epigraph/shared';
import { z } from 'zod';
import type { AiRequest, AiResult } from '../ai/index';
import { rulesOf } from '../ai-modes';
import { type Db, nextRev, transact } from '../db/index';
import { aiJobError, JobError, type JobHandler, leaveRoomThisWeek } from '../jobs/index';
import type { Services } from '../services';
import { type AuditItem, auditContent } from './audit';
import { checkQuotes, itemsWithUnknownNames, tidy } from './check';
import { chapterTag, contextAsOf, describeKnowledge } from './context';
import { areTicked, createEvidence, type Evidence, type ReadScope, readScope } from './evidence';
import {
  diagramQuotes,
  type Replacement,
  recapItems,
  removeItems,
  replaceItems,
  rewritableText,
  subjectOf,
} from './items';
import { withKeptAnswer } from './kept';
import { isOutdated } from './outdated';
import { RECAP_PARTS_SYSTEM, recapSystem } from './prompts/recap';
import { REWRITE_SYSTEM } from './prompts/rewrite';
import { publishRecap, publishRecapParts } from './publish';
import { runReview } from './review';
import { runStory } from './story';
import { attribute, plain, readUpTo } from './text';
import { isTie, settleTie } from './ties';

/** A long chapter with many cards can take several minutes. */
const RECAP_TIMEOUT_MS = 10 * 60_000;
const REWRITE_TIMEOUT_MS = 5 * 60_000;

const AiRewrite = z.object({
  items: z.array(
    z.object({
      key: z.string().describe('Key of the listed item'),
      text: z.string().nullable().describe('The corrected text, or null when nothing can be kept'),
      quotes: z.array(AiQuote),
    }),
  ),
});

const unwrap = <T>(result: AiResult<T>): T => {
  if (result.ok) return result.data;
  throw aiJobError(result);
};

/** What one recap needs in every step. */
interface Work {
  services: Services;
  ownerId: Id;
  bookId: Id;
  chapterKey: string;
  /** The reading position for prompts. */
  position: string;
  /** The chapter and the knowledge, as the writer saw them. */
  material: string;
  known: string;
  evidence: Evidence;
  chapterIdOf: (key: string) => Id | undefined;
  /** Throws when a chapter behind the material is no longer ticked. Call it before each use of the material. */
  requireTicks: () => void;
  signal: AbortSignal;
}

/** Keys of the statements that may not be shown: an AI check, and a check in code for names it was not given. */
const findFlagged = async (work: Work, recap: AiRecap, only?: ReadonlySet<string>): Promise<Set<string>> => {
  const wanted = (key: string) => !only || only.has(key);
  const items = recapItems(recap).filter((item) => wanted(item.key));
  if (items.length === 0) return new Set();
  work.requireTicks();
  const diagrams = recap.points.flatMap(({ visual }) => (visual?.type === 'diagram' ? [visual.diagram] : []));
  const cited = [
    ...[
      ...recap.points,
      ...recap.explained,
      ...recap.missed,
      ...recap.scenes,
      ...recap.proposedAnswers,
    ].flatMap((entry) => entry.quotes),
    ...diagrams.flatMap(diagramQuotes),
  ]
    .map((quote) => work.chapterIdOf(quote.chapter))
    .filter((id) => id !== undefined);
  const ask = () =>
    auditContent(work.services, {
      ownerId: work.ownerId,
      bookId: work.bookId,
      chapterIds: [...new Set([work.evidence.chapter.id, ...cited])],
      readerIsAt: work.position,
      items,
      known: work.known,
      signal: work.signal,
    });
  const first = await ask();
  // An answer in the wrong form is worth a second question, because the job would write the whole recap again.
  const audit = unwrap(!first.ok && first.reason === 'bad_output' ? await ask() : first);
  const strange = [...itemsWithUnknownNames(recap, work.material)].filter(wanted);
  return new Set([...audit.items.map((item) => item.key), ...strange]);
};

/** Asks once for a better version of the flagged statements. Only versions that pass all checks are used. */
const rewrite = async (
  work: Work,
  recap: AiRecap,
  flagged: ReadonlySet<string>,
): Promise<{ recap: AiRecap; flagged: Set<string> }> => {
  const items = [...flagged].flatMap((key): Pick<AuditItem, 'key' | 'text'>[] => {
    const text = rewritableText(recap, key);
    return text ? [{ key, text }] : [];
  });
  if (items.length === 0) return { recap, flagged: new Set(flagged) };
  work.requireTicks();
  const lines = items.map(({ key, text }) => {
    const subject = subjectOf(recap, key);
    const about = subject === null ? '' : ` about="${attribute(subject)}"`;
    return `<item key="${key}"${about}>${plain(text)}</item>`;
  });

  const request: AiRequest<z.infer<typeof AiRewrite>> = {
    task: 'recap',
    subject: work.chapterKey,
    system: REWRITE_SYSTEM,
    prompt: [
      work.material,
      `<items>\n${lines.join('\n')}\n</items>`,
      `The new chapter is ${work.chapterKey}. Write each item again.`,
    ].join('\n\n'),
    schema: AiRewrite,
    tier: 'main',
    timeoutMs: REWRITE_TIMEOUT_MS,
    signal: work.signal,
  };
  const result = await work.services.engine.run(request);
  if (!result.ok && (result.reason === 'bad_output' || result.reason === 'refused')) {
    return { recap, flagged: new Set(flagged) };
  }
  const asked = new Set(items.map((item) => item.key));
  const replacements = new Map<string, Replacement>();
  for (const { key, text, quotes } of unwrap(result).items) {
    if (!asked.has(key) || !text?.trim()) continue;
    const onlyHere = /\.(facts|clues)\./.test(key);
    const checked = quotes
      .map((quote) => work.evidence.checked(quote))
      .filter((quote) => quote !== null)
      .filter((quote) => !onlyHere || quote.chapter === work.chapterKey);
    if (checked.length > 0) replacements.set(key, { text: text.trim(), quotes: checked });
  }
  const changed = replaceItems(recap, replacements);
  const still = await findFlagged(work, changed, new Set(replacements.keys()));
  return {
    recap: changed,
    flagged: new Set([...flagged].filter((key) => !replacements.has(key) || still.has(key))),
  };
};

/** A card without a summary says too little, so its texts are written again in every mode. */
const WORTH_A_REWRITE = {
  cards: /^cards\./,
  shown: /^(?:cards|points|explained)\.|^summary$/,
  all: /./,
};

/**
 * The recap is good without the flagged statements, so a limit or a slow answer at this step does not cost
 * the long first call. Without a single good point it is worth another try.
 */
const rewriteOrLeaveOut: typeof rewrite = async (work, recap, flagged) => {
  const { rewrites } = rulesOf(work.services.db, work.bookId);
  // Without one good point there is nothing to read, so then every mode asks again.
  const isEmpty = removeItems(recap, flagged).points.length === 0;
  const wanted = [...flagged].filter((key) => isEmpty || WORTH_A_REWRITE[rewrites].test(key));
  try {
    const better = await rewrite(work, recap, new Set(wanted));
    return {
      ...better,
      flagged: new Set([...flagged].filter((k) => !wanted.includes(k) || better.flagged.has(k))),
    };
  } catch (error) {
    const stopped = !(error instanceof JobError) || error.reason === null || error.reason === 'cancelled';
    if (stopped || removeItems(recap, flagged).points.length === 0) throw error;
    return { recap, flagged: new Set(flagged) };
  }
};

const NOTHING_ELSE: Omit<AiRecap, 'points' | 'explained'> = {
  summary: '',
  missed: [],
  scenes: [],
  cards: [],
  relationships: [],
  mysteries: [],
  proposedAnswers: [],
  suggestedQuestions: [],
};

const setState = (db: Db, ownerId: Id, chapterId: Id, jobId: Id | null, state: 'running' | 'none') =>
  transact(db, () => {
    const rev = nextRev(db, ownerId);
    db.prepare(
      'UPDATE chapters SET recap_state = ?, recap_error = NULL, recap_job_id = ?, rev = ? WHERE id = ? AND owner_id = ?',
    ).run(state, jobId, rev, chapterId, ownerId);
    return rev;
  });

/**
 * Handles `recap`: prompt from the chapter and the visible knowledge, one AI call, quote check, audit, one
 * more try for flagged parts, then `publishRecap`. The queue sets `chapters.recap_state` when it fails.
 */
export const runRecapJob: JobHandler = async (run, services) => {
  try {
    if (run.chapterId) await makeRecap(run, services);
    else if (run.targetId && run.targetId === run.bookId) await runStory(run, services);
    else if (run.targetId && isTie(services.db, run.targetId)) await settleTie(run, services);
    else if (run.targetId) await writePartsAgain(run, services);
    // The look at the whole book has no target of its own.
    else await runReview(run, services);
  } catch (error) {
    // An earlier chapter was unticked while the AI was working. The next try uses what is ticked then.
    if (error instanceof ApiError && error.code === 'chapter_not_read') {
      throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
    }
    throw error;
  }
};

/** The prompt material of a chapter, and what the checks of the answer need. */
const prepare = (services: Services, scope: ReadScope) => {
  const { db } = services;
  const { ownerId, chapterId } = scope;
  const { chapter } = createEvidence(db, scope);
  const knowledge = describeKnowledge(contextAsOf(db, scope), scope, chapter);
  const label = chapterLabel(chapter);
  const position = readUpTo(label, scope.skipped);
  const material = [knowledge.text, chapterTag(scope.key, chapter)].filter(Boolean).join('\n\n');
  const requireTicks = () => {
    if (areTicked(db, ownerId, [chapterId, ...knowledge.chapterIds])) return;
    throw new JobError('ai_cancelled', { reason: 'cancelled', retry: true });
  };
  /** Call it after the AI answered. Ticks may have changed, so quotes are checked against what is ticked now. */
  const start = (signal: AbortSignal): Work => {
    const current = readScope(db, ownerId, chapterId);
    if (!current) throw new JobError('ai_cancelled', { reason: 'cancelled' });
    requireTicks();
    return {
      services,
      ownerId,
      bookId: scope.bookId,
      chapterKey: scope.key,
      position,
      material,
      known: knowledge.text,
      evidence: createEvidence(db, current),
      chapterIdOf: (key) => current.chapters.get(key),
      requireTicks,
      signal,
    };
  };
  return { knowledge, label, position, material, start };
};

/** Explains a chapter again whose recap comes from an earlier version. The old parts stay until it is done. */
const writePartsAgain: JobHandler = async ({ ownerId, targetId, signal }, services) => {
  const { db } = services;
  const recap = db
    .prepare<[Id | null, Id], { id: Id; chapterId: Id }>(
      'SELECT id, chapter_id AS chapterId FROM recaps WHERE id = ? AND owner_id = ?',
    )
    .get(targetId, ownerId);
  const scope = recap && readScope(db, ownerId, recap.chapterId);
  if (!scope || !isOutdated(db, recap.id)) return;
  leaveRoomThisWeek(services, { extra: true });
  const task = prepare(services, scope);
  const request: AiRequest<AiRecapParts> = {
    task: 'recap',
    subject: scope.key,
    system: RECAP_PARTS_SYSTEM,
    prompt: `${task.material}\n\nExplain ${task.label}. The reader has read up to and including ${task.position}.`,
    schema: AiRecapParts,
    tier: 'main',
    timeoutMs: RECAP_TIMEOUT_MS,
    signal,
  };
  await withKeptAnswer(services, request, async (parts) => {
    const work = task.start(signal);
    const quoted = checkQuotes({ ...NOTHING_ELSE, ...parts }, work.evidence);
    if (quoted.points.length === 0)
      throw new JobError('ai_bad_output', { reason: 'bad_output', retry: true });
    const flagged = await findFlagged(work, quoted);
    const better =
      flagged.size > 0 ? await rewriteOrLeaveOut(work, quoted, flagged) : { recap: quoted, flagged };
    const { points, explained } = removeItems(better.recap, better.flagged);
    if (points.length === 0) throw new JobError('ai_bad_output', { reason: 'bad_output', retry: true });
    const { refs, names, chapterIds: contextChapterIds } = task.knowledge;
    const { bookId, chapterId } = scope;
    const output = { points, explained };
    publishRecapParts(services, {
      ownerId,
      bookId,
      chapterId,
      recapId: recap.id,
      output,
      refs,
      names,
      contextChapterIds,
    });
  });
};

const makeRecap: JobHandler = async (run, services) => {
  const { db, events } = services;
  const { ownerId, chapterId, signal } = run;
  if (!chapterId) throw new JobError('bad_request');
  const scope = readScope(db, ownerId, chapterId);
  if (!scope) {
    // Unticked while the job was waiting. The next tick starts a new one.
    events.publish(ownerId, { type: 'sync', rev: setState(db, ownerId, chapterId, null, 'none') });
    return;
  }
  const done = db
    .prepare<[Id, Id]>('SELECT 1 FROM recaps WHERE chapter_id = ? AND owner_id = ?')
    .get(chapterId, ownerId);
  if (done) return;
  events.publish(ownerId, { type: 'sync', rev: setState(db, ownerId, chapterId, run.id, 'running') });

  const task = prepare(services, scope);
  const request: AiRequest<AiRecap> = {
    task: 'recap',
    subject: scope.key,
    system: recapSystem(rulesOf(db, scope.bookId)),
    prompt: `${task.material}\n\nWrite the notes for ${task.label}. The reader has read up to and including ${task.position}.`,
    schema: AiRecap,
    tier: 'main',
    timeoutMs: RECAP_TIMEOUT_MS,
    signal,
  };
  await withKeptAnswer(services, request, async (written) => {
    const work = task.start(signal);
    const { knowledge } = task;
    const quoted = checkQuotes(written, work.evidence);
    if (quoted.points.length === 0) throw new JobError('ai_bad_output', { reason: 'bad_output' });

    const flagged = await findFlagged(work, quoted);
    const better =
      flagged.size > 0
        ? await rewriteOrLeaveOut(work, quoted, flagged)
        : { recap: quoted, flagged: new Set<string>() };
    const safe = removeItems(better.recap, better.flagged);
    // Without a single safe point there is nothing to read. The points are stored, but only the reader's own
    // request shows them. Cards and mysteries never hold anything that was flagged.
    const held = safe.points.length === 0;
    const points = held ? better.recap.points.map((point) => ({ ...point, visual: null })) : safe.points;
    publishRecap(services, {
      ownerId,
      bookId: scope.bookId,
      chapterId,
      output: tidy({ ...safe, points, summary: safe.summary.trim() || (points[0]?.text ?? '') }),
      refs: knowledge.refs,
      names: knowledge.names,
      contextChapterIds: knowledge.chapterIds,
      held,
    });
  });
};
