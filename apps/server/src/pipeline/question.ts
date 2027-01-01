import {
  AI_SCHEMAS,
  type AnswerBody,
  ApiError,
  api,
  type Id,
  normalizeText,
  now,
  type Question,
  type Rev,
} from '@epigraph/shared';
import type { AiResult } from '../ai/index';
import { type Db, nextRev, transact } from '../db/index';
import { searchPassages, setDeps, visibleRow } from '../db/visible';
import { type App, route } from '../http/route';
import { aiJobError, JobError, type JobHandler } from '../jobs/index';
import type { Services } from '../services';
import { type AuditItem, auditContent } from './audit';
import { areTicked } from './evidence';
import {
  answeredBody,
  checkAnswer,
  cluesOfMystery,
  type Draft,
  hasText,
  notRevealedBody,
} from './question/answer';
import { type Knowledge, loadKnowledge, questionScope } from './question/knowledge';
import {
  ANSWER_SYSTEM,
  type AnswerPrompt,
  buildAnswerPrompt,
  needsSearch,
  RETRY_NOTE,
} from './question/prompt';
import { findTerms } from './question/terms';
import { readUpTo } from './text';

const ANSWER_TIMEOUT_MS = 120_000;
/** Earlier questions that a new one may refer to. */
const EARLIER_QUESTIONS = 3;
const PASSAGES_PER_SEARCH = 40;
/** How often an answer may start again because the reader took a tick away. */
const MAX_STARTS = 3;

interface QuestionRow {
  id: Id;
  book_id: Id;
  text: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'held';
}

const readQuestion = (db: Db, ownerId: Id, id: Id): QuestionRow | undefined =>
  db
    .prepare<[Id, Id], QuestionRow>(
      'SELECT id, book_id, text, state FROM questions WHERE id = ? AND owner_id = ?',
    )
    .get(id, ownerId);

const requireQuestion = (db: Db, ownerId: Id, id: Id): QuestionRow => {
  const row = readQuestion(db, ownerId, id);
  if (!row) throw new ApiError('not_found');
  return row;
};

export const getQuestion = ({ db }: Services, ownerId: Id, id: Id): Question => {
  const row = visibleRow(db, ownerId, 'question', id);
  if (!row) throw new ApiError('not_found');
  return row.data;
};

/** Runs `work` with a new revision and tells the devices about it. */
const change = (services: Services, ownerId: Id, work: (rev: Rev) => void): void => {
  const rev = transact(services.db, () => {
    const next = nextRev(services.db, ownerId);
    work(next);
    return next;
  });
  services.events.publish(ownerId, { type: 'sync', rev });
};

const jobKey = (questionId: Id): string => `question:${questionId}`;

const enqueue = ({ jobs }: Services, ownerId: Id, bookId: Id, questionId: Id): Id =>
  jobs.enqueue(ownerId, { kind: 'question', bookId, targetId: questionId, dedupeKey: jobKey(questionId) }).id;

/** Stores the question and queues its job. The same id twice returns the first one. Throws nothing_read. */
export const askQuestion = (
  services: Services,
  ownerId: Id,
  input: { id: Id; bookId: Id; text: string },
): Question => {
  const { db, jobs } = services;
  if (readQuestion(db, ownerId, input.id)) return getQuestion(services, ownerId, input.id);
  const book = db
    .prepare("SELECT 1 FROM books WHERE id = ? AND owner_id = ? AND state = 'active' AND deleted_at IS NULL")
    .get(input.bookId, ownerId);
  if (!book) throw new ApiError('not_found');
  const scope = questionScope(db, ownerId, input.bookId);
  if (scope === null) throw new ApiError('nothing_read');

  change(services, ownerId, (rev) => {
    const jobId = enqueue(services, ownerId, input.bookId, input.id);
    db.prepare(
      `INSERT INTO questions (id, owner_id, book_id, text, state, scope, job_id, asked_at, rev)
       VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
    ).run(input.id, ownerId, input.bookId, input.text, scope, jobId, now(), rev);
  });
  jobs.wake();
  return getQuestion(services, ownerId, input.id);
};

/** Stops a question that has no answer yet. It can be asked again with `retryQuestion`. */
export const cancelQuestion = (services: Services, ownerId: Id, id: Id): Question => {
  const { state } = requireQuestion(services.db, ownerId, id);
  if (state === 'queued' || state === 'running') {
    services.jobs.cancel(ownerId, [jobKey(id)]);
    change(services, ownerId, (rev) => {
      services.db
        .prepare("UPDATE questions SET state = 'failed', error = 'ai_cancelled', rev = ? WHERE id = ?")
        .run(rev, id);
    });
  }
  return getQuestion(services, ownerId, id);
};

/** Asks a failed or held question again, with the chapters that are ticked now. */
export const retryQuestion = (services: Services, ownerId: Id, id: Id): Question => {
  const { db, jobs } = services;
  const question = requireQuestion(db, ownerId, id);
  if (question.state === 'queued' || question.state === 'running') return getQuestion(services, ownerId, id);
  if (question.state === 'done') throw new ApiError('conflict');
  const scope = questionScope(db, ownerId, question.book_id);
  if (scope === null) throw new ApiError('nothing_read');

  change(services, ownerId, (rev) => {
    const jobId = enqueue(services, ownerId, question.book_id, id);
    db.prepare(
      `UPDATE questions SET state = 'queued', answer = NULL, user_revealed_at = NULL, error = NULL,
         scope = ?, job_id = ?, rev = ? WHERE id = ?`,
    ).run(scope, jobId, rev, id);
    setDeps(db, 'question', id, []);
  });
  jobs.wake();
  return getQuestion(services, ownerId, id);
};

const unwrap = <T>(result: AiResult<T>): T => {
  if (!result.ok) throw aiJobError(result);
  return result.data;
};

/**
 * The questions about the series just before this one, oldest first. Hidden ones are left out. An answer that the check held
 * back is no context, not even after the reader opened it.
 */
const earlierQuestions = (db: Db, ownerId: Id, question: QuestionRow): Question[] =>
  db
    .prepare<[Id, Id, number], { id: Id; held: 0 | 1 }>(
      `SELECT q.id, q.state = 'held' AS held FROM questions q JOIN questions here ON here.id = ?
       JOIN books b ON b.id = q.book_id JOIN books asked ON asked.id = here.book_id
       WHERE q.owner_id = ? AND (b.id = asked.id OR b.series_id = asked.series_id)
         AND q.id <> here.id AND q.state IN ('done', 'held')
         AND (q.asked_at, q.id) < (here.asked_at, here.id)
       ORDER BY q.asked_at DESC, q.id DESC LIMIT ?`,
    )
    .all(question.id, ownerId, EARLIER_QUESTIONS)
    .flatMap(({ id, held }) => {
      const earlier = visibleRow(db, ownerId, 'question', id)?.data;
      if (!earlier || earlier.state === 'hidden') return [];
      return [held ? { ...earlier, answer: null } : earlier];
    })
    .reverse();

interface Result {
  body: AnswerBody;
  deps: Id[];
  held: boolean;
  mysteryId: Id | null;
}

interface Work {
  services: Services;
  ownerId: Id;
  question: QuestionRow;
  knowledge: Knowledge;
  prompt: AnswerPrompt;
  signal: AbortSignal;
}

class TicksChanged extends Error {}

/** Knowledge is only good while all its chapters are ticked. Call it before each use. */
const requireTicks = ({ services, ownerId, knowledge }: Work): void => {
  const ids = knowledge.chapters.map((chapter) => chapter.id);
  if (!areTicked(services.db, ownerId, ids)) throw new TicksChanged();
};

/** Keys of the items that must not be shown as they are. */
const audit = async (
  work: Work,
  items: AuditItem[],
  chapterIds: Id[],
): Promise<{ unsupported: Set<string>; spoiling: Set<string> }> => {
  const { services, ownerId, question, knowledge, signal } = work;
  const unsupported = new Set<string>();
  const spoiling = new Set<string>();
  if (items.length > 0) {
    requireTicks(work);
    const result = await auditContent(services, {
      ownerId,
      bookId: question.book_id,
      chapterIds,
      readerIsAt: readUpTo(knowledge.asOf.label, knowledge.skipped),
      items,
      signal,
    });
    for (const { key, verdict } of unwrap(result).items) {
      if (verdict === 'unsupported') unsupported.add(key);
      else if (verdict !== 'ok') spoiling.add(key);
    }
  }
  return { unsupported, spoiling };
};

/** The fixed sentence with clues. A clue that says too much by being chosen is left out, not discussed. */
const notRevealed = async (work: Work, draft: Draft): Promise<Result> => {
  const { knowledge, question } = work;
  const same = normalizeText(question.text);
  const mystery = knowledge.mysteries.find(({ id, question: known }) =>
    draft.mysteryId === null ? normalizeText(known) === same : id === draft.mysteryId,
  );
  const clues = draft.clues.length > 0 ? draft.clues : cluesOfMystery(mystery, knowledge);
  const items = clues.map(({ quote }, index) => ({
    key: `clue.${index}`,
    text: quote,
    quotes: [quote],
    clueFor: question.text,
  }));
  const { deps } = notRevealedBody(knowledge.asOf.id, clues);
  const { unsupported, spoiling } = await audit(work, items, deps);
  const kept = clues.filter(
    (_, index) => !unsupported.has(`clue.${index}`) && !spoiling.has(`clue.${index}`),
  );
  return { ...notRevealedBody(knowledge.asOf.id, kept), held: false, mysteryId: mystery?.id ?? null };
};

/**
 * One call for the answer and one for the audit. A refused answer gets one more try. What is refused twice
 * is held back, and what cannot be proved twice counts as not revealed.
 */
const answerQuestion = async (work: Work): Promise<Result> => {
  const { services, question, knowledge, prompt, signal } = work;
  for (const lastTry of [false, true]) {
    requireTicks(work);
    const output = unwrap(
      await services.engine.run({
        task: 'answer',
        subject: question.text,
        system: ANSWER_SYSTEM,
        prompt: lastTry ? `${prompt.prompt}\n\n${RETRY_NOTE}` : prompt.prompt,
        schema: AI_SCHEMAS.answer,
        tier: 'main',
        signal,
        timeoutMs: ANSWER_TIMEOUT_MS,
      }),
    );
    const draft = checkAnswer(output, knowledge, prompt, question.text);
    if (output.status === 'not_revealed') return notRevealed(work, draft);
    if (!hasText(draft.blocks)) continue;

    const { mysteryId } = draft;
    if (draft.suspicious) {
      if (lastTry) return { ...answeredBody(draft.blocks), held: true, mysteryId };
      continue;
    }
    const items = draft.blocks.flatMap((entry) => entry.audit ?? []);
    const { unsupported, spoiling } = await audit(work, items, answeredBody(draft.blocks).deps);
    if (spoiling.size > 0) {
      if (lastTry) return { ...answeredBody(draft.blocks), held: true, mysteryId };
      continue;
    }
    const proven = draft.blocks.filter((entry) => !entry.audit || !unsupported.has(entry.audit.key));
    // The first text is the direct answer. What follows would be misleading without it.
    const direct = draft.blocks.find(({ block }) => block.type === 'text');
    if (direct && proven.includes(direct)) return { ...answeredBody(proven), held: false, mysteryId };
  }
  return notRevealed(work, { blocks: [], clues: [], mysteryId: null, suspicious: false });
};

/** Nothing is stored when the question was cancelled in the meantime. */
const publish = (work: Work, result: Result): void => {
  const { services, ownerId, question, knowledge } = work;
  change(services, ownerId, (rev) => {
    requireTicks(work);
    const { changes } = services.db
      .prepare(
        `UPDATE questions SET state = ?, answer = ?, error = NULL, scope = ?,
           mystery_id = COALESCE(mystery_id, ?), rev = ? WHERE id = ? AND state IN ('queued', 'running')`,
      )
      .run(
        result.held ? 'held' : 'done',
        JSON.stringify(result.body),
        knowledge.scope,
        result.mysteryId,
        rev,
        question.id,
      );
    if (changes > 0) setDeps(services.db, 'question', question.id, result.deps);
  });
};

/**
 * Handles `question`: find search words and passages, one AI call, quote check, audit, then store the answer and its deps.
 * The queue writes the state of a question whose job fails, waits or is cancelled.
 */
export const runQuestionJob: JobHandler = async (run, services) => {
  const { db } = services;
  const { ownerId, signal } = run;
  const question = run.targetId === null ? undefined : readQuestion(db, ownerId, run.targetId);
  // An answer that is already there was stored right before the power went out.
  if (!question || question.state === 'done' || question.state === 'held') return;

  change(services, ownerId, (rev) => {
    db.prepare("UPDATE questions SET state = 'running', error = NULL, rev = ? WHERE id = ?").run(
      rev,
      question.id,
    );
  });
  for (let start = 1; start <= MAX_STARTS; start += 1) {
    const knowledge = loadKnowledge(db, ownerId, question.book_id);
    if (!knowledge) throw new JobError('nothing_read');
    const earlier = earlierQuestions(db, ownerId, question);
    const terms = needsSearch(knowledge)
      ? await findTerms(services.engine, knowledge, question.text, earlier.at(-1), signal)
      : null;
    const prompt = buildAnswerPrompt(knowledge, question.text, earlier, terms, (query) =>
      searchPassages(db, ownerId, question.book_id, query, PASSAGES_PER_SEARCH),
    );
    const work: Work = { services, ownerId, question, knowledge, prompt, signal };
    try {
      const result = await answerQuestion(work);
      if (signal.aborted) throw new JobError('ai_cancelled', { reason: 'cancelled' });
      publish(work, result);
      return;
    } catch (error) {
      if (!(error instanceof TicksChanged)) throw error;
    }
  }
  throw new JobError('ai_cancelled', { reason: 'cancelled' });
};

export const questionRoutes = (app: App, services: Services): void => {
  route(app, api.ask, ({ ownerId, body }) => askQuestion(services, ownerId, body));
  route(app, api.question, ({ ownerId, params }) => getQuestion(services, ownerId, params.id));
  route(app, api.cancelQuestion, ({ ownerId, params }) => cancelQuestion(services, ownerId, params.id));
  route(app, api.retryQuestion, ({ ownerId, params }) => retryQuestion(services, ownerId, params.id));
};
