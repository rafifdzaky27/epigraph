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
import { recordCall } from './calls';
import { EngineState, isPauseReason } from './engine-state';
import { showOnTarget } from './targets';
import { JobError, type JobHandler, type JobQueue, type JobRun, LAST_PRIORITY } from './types';

interface JobRow {
  id: Id;
  owner_id: Id;
  kind: JobKind;
  state: 'queued' | 'running' | 'failed' | 'done' | 'cancelled';
  book_id: Id | null;
  chapter_id: Id | null;
  target_id: Id | null;
  dedupe_key: string;
  priority: number;
  attempts: number;
  run_after: Timestamp | null;
  error: ErrorCode | null;
  created_at: Timestamp;
}

interface Running {
  row: JobRow;
  controller: AbortController;
  settled: Promise<void>;
  /** Stopped to begin again. */
  isRestarted: boolean;
}

/**
 * One slot takes only what a reader waits for on the screen and what is over within a minute, so that it never waits
 * behind recaps and drawings, which take minutes. The other one takes everything.
 */
const SLOTS: readonly { kinds: readonly JobKind[] }[] = [
  { kinds: ['question', 'picture_search'] },
  { kinds: JOB_KINDS },
];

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

/** Work that looks for fan art, which `engine` judges, and that also draws, which another AI may order and check. */
const DRAWING_KINDS: readonly JobKind[] = ['picture_generate', 'recap_pictures'];

/** An AI service with its own login and limits, and the jobs that use it. */
interface Service {
  engine: AiEngine;
  state: EngineState;
  kinds: readonly JobKind[];
  limitsCheckedAt: number;
  extrasWereHeld: boolean;
}

/** What a run leaves behind for its end. */
interface Notes {
  failure: string | null;
  /** When a service that refused may be asked again. */
  waitUntil: Timestamp | null;
}

const NOT_KNOWN_MS = 60_000;
const inAWhile = (): Timestamp => new Date(Date.now() + NOT_KNOWN_MS).toISOString();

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
  const { db, events } = base;
  const drawingEngine = base.drawingEngine ?? base.engine;
  const serviceFor = (engine: AiEngine, kinds: readonly JobKind[]): Service => ({
    engine,
    state: new EngineState({ db, engine }),
    kinds,
    limitsCheckedAt: 0,
    extrasWereHeld: true,
  });
  const services =
    drawingEngine === base.engine
      ? [serviceFor(base.engine, JOB_KINDS)]
      : [serviceFor(base.engine, JOB_KINDS), serviceFor(drawingEngine, DRAWING_KINDS)];
  const servicesOf = (kind: JobKind) => services.filter(({ kinds }) => kinds.includes(kind));
  const slots: (Running | null)[] = SLOTS.map(() => null);
  let handlers: Record<JobKind, JobHandler> | null = null;
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let looking: NodeJS.Immediate | undefined;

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

  /** Why a service does nothing for this kind of job now, or null when it works. */
  const stopOf = ({ state }: Service, kind: JobKind) => {
    const pause = isAi(kind) && state.gate === 'closed' ? state.current : null;
    const heldUntil = state.heldUntil(kind);
    if (!pause && heldUntil === null) return null;
    return { pause, heldUntil, until: state.continuesAt(kind) ?? Date.now() + NOT_KNOWN_MS };
  };

  const toJob = (row: JobRow): Job => {
    // A job with two services goes on as long as one of them works.
    const [stop] =
      row.state === 'queued' && servicesOf(row.kind).every((service) => stopOf(service, row.kind))
        ? servicesOf(row.kind)
            .flatMap((service) => stopOf(service, row.kind) ?? [])
            .sort((a, b) => a.until - b.until)
        : [];
    const pause = stop?.pause ?? null;
    const heldUntil = stop?.heldUntil ?? null;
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

  /**
   * The next job for a slot. A recap waits for all unfinished recaps of earlier chapters in its book, and for new ones
   * of earlier books in the series, because it builds on them. It does not wait until old ones are written again, nor
   * for a chapter that is made ready in advance.
   */
  const next = (kinds: readonly JobKind[]): JobRow | undefined => {
    const isFree = (service: Service, kind: JobKind): boolean => {
      const isUsed = () =>
        slots.some(
          (running) => running && isAi(running.row.kind) && servicesOf(running.row.kind).includes(service),
        );
      const mayAsk = service.state.gate !== 'probe' || !isAi(kind) || !isUsed();
      return mayAsk && !stopOf(service, kind);
    };
    const mayRun = (kind: JobKind) => servicesOf(kind).some((service) => isFree(service, kind));
    const allowed = kinds.filter(mayRun);
    return db
      .prepare<[{ kinds: string; now: Timestamp }], JobRow>(
        `SELECT * FROM jobs AS job
         WHERE state = 'queued' AND kind IN (SELECT value FROM json_each(@kinds))
           AND (run_after IS NULL OR run_after <= @now)
           AND NOT (kind = 'recap' AND EXISTS (
             SELECT 1 FROM jobs AS earlier
             WHERE earlier.kind = 'recap' AND earlier.book_id = job.book_id AND earlier.ord < job.ord
               AND earlier.state IN ('queued', 'running') AND earlier.priority <> ${LAST_PRIORITY}
             UNION ALL
             SELECT 1 FROM books here
             JOIN books before ON before.series_id = here.series_id AND before.series_place < here.series_place
             JOIN jobs AS earlier ON earlier.book_id = before.id
             WHERE here.id = job.book_id AND earlier.kind = 'recap' AND earlier.chapter_id IS NOT NULL
               AND earlier.state IN ('queued', 'running') AND earlier.priority <> ${LAST_PRIORITY}))
         ORDER BY priority, ord, id LIMIT 1`,
      )
      .get({ kinds: JSON.stringify(allowed), now: now() });
  };

  /** Records each call, stops it together with the job and pauses the queue at a limit. */
  const trackedEngine = (service: Service, job: JobRow, signal: AbortSignal, notes: Notes): AiEngine => {
    const { engine, state: ai } = service;
    let hasAnswered = false;
    const noteStop = () => {
      notes.waitUntil = new Date(ai.continuesAt(job.kind) ?? Date.now() + NOT_KNOWN_MS).toISOString();
    };
    return {
      name: engine.name,
      title: engine.title,
      ...(engine.holdsAt !== undefined && { holdsAt: engine.holdsAt }),
      status: () => engine.status(),
      async run(request) {
        // The job may have started because its other service works. What was begun here is finished, because
        // a drawing without its check would be lost.
        if (!hasAnswered && servicesOf(job.kind).length > 1 && stopOf(service, job.kind)) {
          noteStop();
          const message = `${engine.name} is held back`;
          return { ok: false, reason: 'usage_limit', resetsAt: notes.waitUntil, message };
        }
        const started = Date.now();
        const before = ai.before;
        const signals = request.signal ? AbortSignal.any([request.signal, signal]) : signal;
        const result = await engine.run({ ...request, signal: signals });
        // After `stop` gave up waiting the database may be closed.
        if (!db.open) return result;
        recordCall(db, {
          ownerId: job.owner_id,
          jobId: job.id,
          bookId: job.book_id,
          engine: engine.name,
          task: request.task,
          tier: request.tier,
          effort: request.effort ?? null,
          failure: result.ok ? null : result.reason,
          usage: result.ok ? result.usage : null,
          durationMs: Date.now() - started,
          windows: engine.status().windows,
        });
        ai.learn(before, result.ok);
        hasAnswered ||= result.ok;
        if (!result.ok) {
          notes.failure = result.message;
          if (isPauseReason(result.reason)) {
            ai.stop(result.reason, result.resetsAt);
            noteStop();
          }
        }
        publishLimits();
        wake();
        return result;
      },
    };
  };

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
  const settle = (
    job: JobRow,
    error: unknown,
    detail: string | null,
    waitUntil: Timestamp | null,
    isRestarted: boolean,
  ): ServerEvent | null => {
    if (byId(job.id)?.state !== 'running') {
      // Cancelled while it ran. When the chapter is ticked again, a new job may already show its own progress.
      return openJob(job.owner_id, job.dedupe_key) ? null : showOnTarget(db, job, 'cancelled', null);
    }
    if (error === undefined) return close(job, 'done', null, null);
    // Neither a stop nor a limit is the fault of the job, so they do not count as a try.
    if (stopping || isRestarted) return queueAgain(job, job.attempts - 1, null, null);
    const reason = reasonOf(error);
    if (error instanceof JobError && isPauseReason(reason)) {
      const [service, other] = servicesOf(job.kind);
      // The other service may still do its part of other jobs.
      if (other) return queueAgain(job, job.attempts - 1, waitUntil ?? inAWhile(), 'ai_cancelled');
      service?.state.stop(reason, error.pauseUntil);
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
    const notes: Notes = { failure: null, waitUntil: null };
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
    const [main, drawing] = servicesOf(job.kind);
    const engine = trackedEngine(main as Service, job, signal, notes);
    try {
      await handler(run, {
        ...base,
        engine,
        drawingEngine: drawing ? trackedEngine(drawing, job, signal, notes) : engine,
        jobs: queue,
      });
    } catch (thrown) {
      error = thrown ?? new Error('empty');
    }
    const isRestarted = slots[index]?.isRestarted ?? false;
    slots[index] = null;
    if (!db.open) return;
    const detail = error === undefined ? null : (notes.failure ?? describeError(error));
    if (detail && !signal.aborted) {
      const code = error instanceof JobError || error instanceof ApiError ? error.code : 'internal';
      console.error(`Job ${job.id} (${job.kind}, try ${job.attempts}): ${code}. ${detail}`);
    }
    const event = transact(db, () => settle(job, error, detail, notes.waitUntil, isRestarted));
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
    const running: Running = { row, controller, settled: Promise.resolve(), isRestarted: false };
    slots[index] = running;
    running.settled = execute(index, row, handler, controller.signal).catch((error) => {
      console.error(`Job ${row.id} could not be closed: ${describeError(error)}`);
    });
    events.publish(row.owner_id, { type: 'status' });
  };

  /** Other programs use the same limits, so the last call does not know how much is left now. */
  const checkLimitsOf = (service: Service, olderThanMs: number) => {
    const { engine, state: ai } = service;
    if (!engine.checkLimits || stopping || Date.now() - service.limitsCheckedAt < olderThanMs) return;
    service.limitsCheckedAt = Date.now();
    void engine.checkLimits().then((isKnown) => {
      if (!isKnown || !db.open) return;
      ai.learnLimits();
      publishLimits();
      wake();
    });
  };

  /** Jobs that made room for more important work go on as soon as that is not needed any more. */
  const releaseExtras = (service: Service) => {
    const isHeld = service.state.holdsExtras;
    if (service.extrasWereHeld && !isHeld) {
      const { changes } = db
        .prepare(
          `UPDATE jobs SET run_after = NULL, error = NULL
           WHERE state = 'queued' AND error = 'ai_cancelled' AND run_after IS NOT NULL
             AND kind IN (SELECT value FROM json_each(?))`,
        )
        .run(JSON.stringify(service.kinds));
      if (changes > 0) publishLimits();
    }
    service.extrasWereHeld = isHeld;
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
    const times = services.flatMap(({ state, kinds }) =>
      kinds.map((kind) => state.continuesAt(kind) ?? Number.POSITIVE_INFINITY),
    );
    const left = Math.min(...times) - Date.now();
    timer = setTimeout(wake, left > 0 ? Math.min(left + 100, LOOK_AGAIN_MS) : LOOK_AGAIN_MS);
    // The end of a job could not be written, for example because the disk was full.
    resume();
    for (const running of slots) {
      if (running && byId(running.row.id)?.state !== 'running') running.controller.abort();
    }
    const waiting = db
      .prepare<[], JobKind>("SELECT DISTINCT kind FROM jobs WHERE state = 'queued'")
      .pluck()
      .all();
    for (const service of services) {
      if (service.state.noticeLogin()) {
        publishLimits();
        checkLimitsOf(service, 0);
      }
      if (waiting.some((kind) => service.kinds.includes(kind))) {
        checkLimitsOf(service, CHECK_LIMITS_MS.waiting);
      }
      releaseExtras(service);
    }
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
            input.isLast ? LAST_PRIORITY : JOB_PRIORITY[input.kind],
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

    restart(ownerId, bookIds) {
      for (const running of slots) {
        if (running?.row.owner_id !== ownerId || !bookIds.includes(running.row.book_id ?? '')) continue;
        running.isRestarted = true;
        running.controller.abort();
      }
    },

    list(ownerId) {
      return db
        .prepare<[Id, number], JobRow>(
          `SELECT * FROM jobs WHERE owner_id = ? AND (state IN ('queued', 'running')
             OR (state = 'failed' AND NOT (priority = ${LAST_PRIORITY} AND NOT EXISTS (
               SELECT 1 FROM reads r WHERE r.owner_id = jobs.owner_id AND r.chapter_id = jobs.chapter_id))))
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

    checkLimits() {
      for (const service of services) checkLimitsOf(service, CHECK_LIMITS_MS.shown);
    },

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
