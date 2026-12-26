import {
  AI_JOB_KINDS,
  AiFailureReason,
  ApiError,
  aiErrorCode,
  type ErrorCode,
  type Id,
  JOB_KINDS,
  JOB_MAX_ATTEMPTS,
  JOB_PRIORITY,
  type Job,
  type JobKind,
  newId,
  now,
  type ServerEvent,
  type Timestamp,
} from '@epigraph/shared';
import type { AiEngine } from '../ai/index';
import { transact } from '../db/index';
import { describeError } from '../describe-error';
import type { Services } from '../services';
import { BACKGROUND_KINDS, EngineState, isPauseReason } from './engine-state';
import { showOnTarget } from './targets';
import { JobError, type JobHandler, type JobQueue, type JobRun } from './types';

interface JobRow {
  id: Id;
  owner_id: Id;
  kind: JobKind;
  state: 'queued' | 'running' | 'failed' | 'done' | 'cancelled';
  book_id: Id | null;
  chapter_id: Id | null;
  target_id: Id | null;
  dedupe_key: string;
  attempts: number;
  run_after: Timestamp | null;
  error: ErrorCode | null;
  created_at: Timestamp;
}

interface Running {
  row: JobRow;
  controller: AbortController;
  settled: Promise<void>;
}

/** One slot takes only questions, so that they never wait behind recaps. The other one takes everything. */
const SLOTS: readonly { kinds: readonly JobKind[] }[] = [{ kinds: ['question'] }, { kinds: JOB_KINDS }];

const MINUTE = 60_000;
/** Wait before the second and the third try. */
const BACKOFF_MS = [MINUTE, 5 * MINUTE];
/**
 * A recap goes on for half a day while the server has no internet. Later recaps wait for it, because they need what
 * it knows.
 */
const OUTAGE = { tries: 24, waitMs: 30 * MINUTE };
/** The clock can jump after the machine slept, and a new login has no event. So look at least this often. */
const LOOK_AGAIN_MS = MINUTE;
/** The container gets 30 seconds to stop. The engine needs up to 5 of them to end its process. */
const STOP_MS = 15_000;
const MAX_LISTED = 100;
/** Somebody looks at the limits, or work waits for them. */
const CHECK_LIMITS_MS = { shown: MINUTE, waiting: 5 * MINUTE };

const isAi = (kind: JobKind) => AI_JOB_KINDS.includes(kind);

const reasonOf = (error: unknown): AiFailureReason | null => {
  if (!(error instanceof JobError)) return null;
  return error.reason ?? AiFailureReason.safeParse(error.code.replace(/^ai_/, '')).data ?? null;
};

/** Milliseconds until the next try, or null when there is none. */
const retryDelay = (job: JobRow, error: unknown): number | null => {
  if (!(error instanceof JobError)) return null;
  const reason = reasonOf(error);
  const isOutage = job.kind === 'recap' && reason === 'temporary';
  if (job.attempts >= (isOutage ? OUTAGE.tries : JOB_MAX_ATTEMPTS)) return null;
  if (reason === 'bad_output') return job.attempts === 1 ? 0 : null;
  // The ticks changed while it ran. Waiting would only hold up the later recaps of the book.
  if (reason === 'cancelled' && error.retry) return 0;
  const later = error.retry || reason === 'temporary' || reason === 'timed_out';
  if (!later || job.kind === 'question') return null;
  // Spread a little, so that jobs which failed together do not return together.
  return (BACKOFF_MS[job.attempts - 1] ?? OUTAGE.waitMs) * (1 + Math.random() * 0.2);
};

export const createJobQueue = (base: Omit<Services, 'jobs'>): JobQueue => {
  const { db, events, engine } = base;
  const ai = new EngineState(base);
  const slots: (Running | null)[] = SLOTS.map(() => null);
  let handlers: Record<JobKind, JobHandler> | null = null;
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let looking: NodeJS.Immediate | undefined;
  let limitsCheckedAt = 0;
  let extrasWereHeld = true;

  const publish = (ownerId: Id, event: ServerEvent | null) => {
    if (event) events.publish(ownerId, event);
  };
  /** The limits belong to the server, so every user sees them. */
  const publishLimits = () => {
    for (const id of db.prepare<[], Id>('SELECT id FROM users').pluck().all()) {
      events.publish(id, { type: 'status' });
    }
  };

  const byId = (id: Id) => db.prepare<[Id], JobRow>('SELECT * FROM jobs WHERE id = ?').get(id);
  const openJob = (ownerId: Id, dedupeKey: string) =>
    db
      .prepare<[Id, string], JobRow>(
        "SELECT * FROM jobs WHERE owner_id = ? AND dedupe_key = ? AND state IN ('queued', 'running')",
      )
      .get(ownerId, dedupeKey);

  const toJob = (row: JobRow): Job => {
    const pause = row.state === 'queued' && isAi(row.kind) && ai.gate === 'closed' ? ai.current : null;
    const heldUntil =
      row.state === 'queued' && BACKGROUND_KINDS.includes(row.kind) ? ai.backgroundHeldUntil : null;
    return {
      id: row.id,
      kind: row.kind,
      state: pause || heldUntil ? 'paused' : (row.state as Job['state']),
      bookId: row.book_id,
      chapterId: row.chapter_id,
      targetId: row.target_id,
      attempts: row.attempts,
      error: pause ? aiErrorCode(pause.reason) : row.error,
      resumesAt: pause ? pause.resetsAt : (heldUntil ?? row.run_after),
      createdAt: row.created_at,
    };
  };

  /** The next job for a slot. A recap waits for all unfinished recaps of earlier chapters in its book. */
  const next = (kinds: readonly JobKind[]): JobRow | undefined => {
    const aiRuns = slots.some((running) => running && isAi(running.row.kind));
    const mayAsk = ai.gate === 'open' || (ai.gate === 'probe' && !aiRuns);
    const held = ai.backgroundHeldUntil !== null;
    const allowed = kinds.filter(
      (kind) => (mayAsk || !isAi(kind)) && !(held && BACKGROUND_KINDS.includes(kind)),
    );
    return db
      .prepare<[{ kinds: string; now: Timestamp }], JobRow>(
        `SELECT * FROM jobs AS job
         WHERE state = 'queued' AND kind IN (SELECT value FROM json_each(@kinds))
           AND (run_after IS NULL OR run_after <= @now)
           AND NOT (kind = 'recap' AND EXISTS (
             SELECT 1 FROM jobs AS earlier
             WHERE earlier.kind = 'recap' AND earlier.book_id = job.book_id AND earlier.ord < job.ord
               AND earlier.state IN ('queued', 'running')))
         ORDER BY priority, ord, id LIMIT 1`,
      )
      .get({ kinds: JSON.stringify(allowed), now: now() });
  };

  /** Records each call, stops it together with the job and pauses the queue at a limit. */
  const trackedEngine = (job: JobRow, signal: AbortSignal, notes: { failure: string | null }): AiEngine => ({
    name: engine.name,
    status: () => engine.status(),
    async run(request) {
      const started = Date.now();
      const before = ai.before;
      const signals = request.signal ? AbortSignal.any([request.signal, signal]) : signal;
      const result = await engine.run({ ...request, signal: signals });
      // After `stop` gave up waiting the database may be closed.
      if (!db.open) return result;
      const usage = result.ok ? result.usage : null;
      const { windows } = engine.status();
      db.prepare(
        `INSERT INTO ai_calls
           (id, owner_id, job_id, engine, task, tier, failure, input_tokens, output_tokens, duration_ms, at,
            model, cache_read_tokens, cache_write_tokens, windows)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        newId(),
        job.owner_id,
        job.id,
        engine.name,
        request.task,
        request.tier,
        result.ok ? null : result.reason,
        usage?.inputTokens ?? 0,
        usage?.outputTokens ?? 0,
        usage?.durationMs ?? Date.now() - started,
        now(),
        usage?.model ?? null,
        usage?.cacheReadTokens ?? 0,
        usage?.cacheWriteTokens ?? 0,
        windows.length > 0 ? JSON.stringify(windows) : null,
      );
      ai.learn(before, result.ok);
      if (!result.ok) {
        notes.failure = result.message;
        if (isPauseReason(result.reason)) ai.stop(result.reason, result.resetsAt);
      }
      publishLimits();
      wake();
      return result;
    },
  });

  const queueAgain = (job: JobRow, attempts: number, runAfter: Timestamp | null, error: ErrorCode | null) => {
    db.prepare(
      "UPDATE jobs SET state = 'queued', attempts = ?, run_after = ?, error = ?, started_at = NULL WHERE id = ?",
    ).run(attempts, runAfter, error, job.id);
    return showOnTarget(db, job, 'queued', null);
  };

  const close = (job: JobRow, state: 'done' | 'failed', error: ErrorCode | null, detail: string | null) => {
    db.prepare(
      'UPDATE jobs SET state = ?, error = ?, error_detail = ?, run_after = NULL, finished_at = ? WHERE id = ?',
    ).run(state, error, detail, now(), job.id);
    return state === 'failed' ? showOnTarget(db, job, 'failed', error) : null;
  };

  /** Writes how a run ended. `error` is undefined after a success. */
  const settle = (job: JobRow, error: unknown, detail: string | null): ServerEvent | null => {
    if (byId(job.id)?.state !== 'running') {
      // Cancelled while it ran. When the chapter is ticked again, a new job may already show its own progress.
      return openJob(job.owner_id, job.dedupe_key) ? null : showOnTarget(db, job, 'cancelled', null);
    }
    if (error === undefined) return close(job, 'done', null, null);
    // Neither a stop nor a limit is the fault of the job, so they do not count as a try.
    if (stopping) return queueAgain(job, job.attempts - 1, null, null);
    const reason = reasonOf(error);
    if (error instanceof JobError && isPauseReason(reason)) {
      ai.stop(reason, error.pauseUntil);
      return queueAgain(job, job.attempts - 1, null, null);
    }
    const code = error instanceof JobError || error instanceof ApiError ? error.code : 'internal';
    if (error instanceof JobError && error.waitUntil) {
      return queueAgain(job, job.attempts - 1, error.waitUntil, code);
    }
    const delay = retryDelay(job, error);
    if (delay === null) return close(job, 'failed', code, detail);
    return queueAgain(job, job.attempts, delay > 0 ? new Date(Date.now() + delay).toISOString() : null, code);
  };

  const execute = async (index: number, job: JobRow, handler: JobHandler, signal: AbortSignal) => {
    const notes: { failure: string | null } = { failure: null };
    const run: JobRun = {
      id: job.id,
      ownerId: job.owner_id,
      kind: job.kind,
      bookId: job.book_id,
      chapterId: job.chapter_id,
      targetId: job.target_id,
      attempt: job.attempts,
      signal,
    };
    let error: unknown;
    try {
      await handler(run, { ...base, engine: trackedEngine(job, signal, notes), jobs: queue });
    } catch (thrown) {
      error = thrown ?? new Error('empty');
    }
    slots[index] = null;
    if (!db.open) return;
    const detail = error === undefined ? null : (notes.failure ?? describeError(error));
    if (detail && !signal.aborted) {
      const code = error instanceof JobError || error instanceof ApiError ? error.code : 'internal';
      console.error(`Job ${job.id} (${job.kind}, try ${job.attempts}): ${code}. ${detail}`);
    }
    const event = transact(db, () => settle(job, error, detail));
    publish(job.owner_id, event);
    publishLimits();
    wake();
  };

  const begin = (index: number, found: JobRow, handler: JobHandler) => {
    const row = { ...found, attempts: found.attempts + 1 };
    db.prepare(
      "UPDATE jobs SET state = 'running', attempts = ?, started_at = ?, run_after = NULL, error = NULL WHERE id = ?",
    ).run(row.attempts, now(), row.id);
    const controller = new AbortController();
    const running: Running = { row, controller, settled: Promise.resolve() };
    slots[index] = running;
    running.settled = execute(index, row, handler, controller.signal).catch((error) => {
      console.error(`Job ${row.id} could not be closed: ${describeError(error)}`);
    });
    events.publish(row.owner_id, { type: 'status' });
  };

  /** Other programs use the same limits, so the last call does not know how much is left now. */
  const checkLimits = (olderThanMs: number) => {
    if (!engine.checkLimits || stopping || Date.now() - limitsCheckedAt < olderThanMs) return;
    limitsCheckedAt = Date.now();
    void engine.checkLimits().then((isKnown) => {
      if (!isKnown || !db.open) return;
      ai.learnLimits();
      publishLimits();
      wake();
    });
  };

  /** Jobs that made room for more important work go on as soon as that is not needed any more. */
  const releaseExtras = () => {
    const isHeld = ai.holdsExtras;
    if (extrasWereHeld && !isHeld) {
      const { changes } = db
        .prepare(
          `UPDATE jobs SET run_after = NULL, error = NULL
           WHERE state = 'queued' AND error = 'ai_cancelled' AND run_after IS NOT NULL`,
        )
        .run();
      if (changes > 0) publishLimits();
    }
    extrasWereHeld = isHeld;
  };

  /** Queues jobs again that are marked as running although no slot works on them. */
  const resume = () => {
    const held = new Set(slots.map((slot) => slot?.row.id));
    const events = transact(db, () =>
      db
        .prepare<[], JobRow>("SELECT * FROM jobs WHERE state = 'running'")
        .all()
        .filter((row) => !held.has(row.id))
        .map((row) => {
          // A job that was running at several sudden stops is probably the cause of them.
          const again = row.attempts < JOB_MAX_ATTEMPTS;
          const event = again
            ? queueAgain(row, row.attempts, null, null)
            : close(row, 'failed', 'internal', 'the server stopped');
          return { ownerId: row.owner_id, event };
        }),
    );
    for (const { ownerId, event } of events) publish(ownerId, event);
  };

  const look = () => {
    looking = undefined;
    if (!handlers || stopping) return;
    clearTimeout(timer);
    // At the end of a limit at once, because the reader was told that time.
    const left = (ai.continuesAt ?? Number.POSITIVE_INFINITY) - Date.now();
    timer = setTimeout(wake, left > 0 ? Math.min(left + 100, LOOK_AGAIN_MS) : LOOK_AGAIN_MS);
    // The end of a job could not be written, for example because the disk was full.
    resume();
    for (const running of slots) {
      if (running && byId(running.row.id)?.state !== 'running') running.controller.abort();
    }
    if (ai.noticeLogin()) {
      publishLimits();
      checkLimits(0);
    }
    if (db.prepare("SELECT 1 FROM jobs WHERE state = 'queued' LIMIT 1").get()) {
      checkLimits(CHECK_LIMITS_MS.waiting);
    }
    releaseExtras();
    for (const [index, slot] of SLOTS.entries()) {
      const row = slots[index] ? undefined : next(slot.kinds);
      if (row) begin(index, row, handlers[row.kind]);
    }
  };

  const wake = () => {
    if (!handlers || stopping) return;
    looking ??= setImmediate(() => {
      try {
        look();
      } catch (error) {
        // For example a full disk. Reading still works, so the server stays up and looks again later.
        console.error(`The job queue could not continue: ${describeError(error)}`);
      }
    });
  };

  const queue: JobQueue = {
    enqueue(ownerId, input) {
      return transact(db, () => {
        const existing = openJob(ownerId, input.dedupeKey);
        if (existing) return toJob(existing);
        // The new job takes the place of one that failed.
        db.prepare(
          "UPDATE jobs SET state = 'cancelled' WHERE owner_id = ? AND dedupe_key = ? AND state = 'failed'",
        ).run(ownerId, input.dedupeKey);
        const row = db
          .prepare<unknown[], JobRow>(
            `INSERT INTO jobs
               (id, owner_id, kind, priority, ord, state, book_id, chapter_id, target_id, dedupe_key, created_at)
             VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?) RETURNING *`,
          )
          .get(
            newId(),
            ownerId,
            input.kind,
            JOB_PRIORITY[input.kind],
            input.ord ?? 0,
            input.bookId,
            input.chapterId ?? null,
            input.targetId ?? null,
            input.dedupeKey,
            now(),
          ) as JobRow;
        wake();
        return toJob(row);
      });
    },

    retry(ownerId, jobId) {
      const { job, event } = transact(db, () => {
        const row = byId(jobId);
        if (row?.owner_id !== ownerId) throw new ApiError('not_found');
        if (row.state !== 'failed')
          throw new ApiError('conflict', 'This job is not waiting for another try.');
        const event = queueAgain(row, 0, null, null);
        return { job: toJob(byId(jobId) as JobRow), event };
      });
      publish(ownerId, event);
      events.publish(ownerId, { type: 'status' });
      wake();
      return job;
    },

    cancel(ownerId, dedupeKeys) {
      transact(db, () => {
        const rows = db
          .prepare<[Timestamp, Id, string], JobRow>(
            `UPDATE jobs SET state = 'cancelled', finished_at = ?
             WHERE owner_id = ? AND dedupe_key IN (SELECT value FROM json_each(?))
               AND state IN ('queued', 'running', 'failed') RETURNING *`,
          )
          .all(now(), ownerId, JSON.stringify(dedupeKeys));
        for (const row of rows) showOnTarget(db, row, 'cancelled', null);
      });
      wake();
    },

    list(ownerId) {
      return db
        .prepare<[Id, number], JobRow>(
          `SELECT * FROM jobs WHERE owner_id = ? AND state IN ('queued', 'running', 'failed')
           ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, priority, ord, id LIMIT ?`,
        )
        .all(ownerId, MAX_LISTED)
        .map(toJob);
    },

    start(given) {
      resume();
      handlers = given;
      wake();
    },

    wake,

    checkLimits: () => checkLimits(CHECK_LIMITS_MS.shown),

    async stop() {
      stopping = true;
      clearTimeout(timer);
      clearImmediate(looking);
      const running = slots.filter((slot) => slot !== null);
      for (const { controller } of running) controller.abort();
      let giveUp: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(running.map(({ settled }) => settled)),
        new Promise((resolve) => {
          giveUp = setTimeout(resolve, STOP_MS);
        }),
      ]);
      clearTimeout(giveUp);
      // What still runs is marked as running and starts again at the next start.
    },
  };
  return queue;
};
