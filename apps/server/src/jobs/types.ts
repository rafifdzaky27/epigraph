import {
  type AiFailureReason,
  aiErrorCode,
  type ErrorCode,
  type Id,
  type Job,
  type JobKind,
  type Timestamp,
} from '@epigraph/shared';
import type { AiResult } from '../ai/index';
import type { Services } from '../services';

/** Behind every kind of work in `JOB_PRIORITY`. Only what is made ready before its tick has it. */
export const LAST_PRIORITY = 90;

export interface JobInput {
  kind: JobKind;
  bookId: Id | null;
  chapterId?: Id;
  /** The question or picture request the job works for. */
  targetId?: Id;
  /** Reading order for recaps. Pictures of cards get theirs from `mainCardsFirst`. */
  ord?: number;
  /** While a job with the same key is unfinished, `enqueue` returns that job. */
  dedupeKey: string;
  /** Behind all other work, with `LAST_PRIORITY`. */
  isLast?: boolean;
}

export interface JobRun {
  id: Id;
  ownerId: Id;
  kind: JobKind;
  bookId: Id | null;
  chapterId: Id | null;
  targetId: Id | null;
  /** 1 for the first try. */
  attempt: number;
  /** Aborted when the server stops, and the job is queued again. Also aborted when the job was cancelled. */
  signal: AbortSignal;
}

/**
 * Throw this from a handler to say how the job ends. The codes of `usage_limit`, `login_required` and
 * `access_denied` pause all AI jobs. Those of `temporary` and `timed_out` are tried again later, except for
 * questions, whose reader is waiting and sees the error at once. `bad_output` is tried once more right away.
 * `retry` asks for later tries with any other code. `waitUntil` runs the job again at that time, without
 * counting the try. Everything else fails at once.
 */
export class JobError extends Error {
  readonly code: ErrorCode;
  readonly retry: boolean;
  readonly pauseUntil: Timestamp | null;
  readonly waitUntil: Timestamp | null;
  readonly reason: AiFailureReason | null;

  constructor(
    code: ErrorCode,
    options: {
      retry?: boolean;
      pauseUntil?: Timestamp | null;
      waitUntil?: Timestamp;
      reason?: AiFailureReason;
    } = {},
  ) {
    super(code);
    this.name = 'JobError';
    this.code = code;
    this.retry = options.retry ?? false;
    this.pauseUntil = options.pauseUntil ?? null;
    this.waitUntil = options.waitUntil ?? null;
    this.reason = options.reason ?? null;
  }
}

/** The error for a failed AI call. */
export const aiJobError = (failure: Extract<AiResult<unknown>, { ok: false }>): JobError =>
  new JobError(aiErrorCode(failure.reason), { reason: failure.reason, pauseUntil: failure.resetsAt });

/**
 * Gets services whose engine stops with `run.signal`, records each call in `ai_calls` and pauses the queue at a
 * limit. Handlers can run twice after a power loss, so they publish their result in one transaction. */
export type JobHandler = (run: JobRun, services: Services) => Promise<void>;

export interface JobQueue {
  /** Adds a job. Safe inside a transaction: the worker looks for it after the current synchronous code. */
  enqueue(ownerId: Id, input: JobInput): Job;
  /** Queues a failed job again. Throws not_found or conflict. */
  retry(ownerId: Id, jobId: Id): Job;
  /** Stops waiting and running jobs and forgets failed ones, for example recaps of unticked chapters. */
  cancel(ownerId: Id, dedupeKeys: string[]): void;
  /** Stops the running jobs of these books and lets them begin again, because something they started with has changed. */
  restart(ownerId: Id, bookIds: Id[]): void;
  /** Unfinished and failed jobs in the order they will run, at most 100. */
  list(ownerId: Id): Job[];
  /** Starts the worker. Jobs that were running at the last stop are queued again. */
  start(handlers: Record<JobKind, JobHandler>): void;
  /** Tells the worker to look for work now. */
  wake(): void;
  /** Learns anew how much of the AI limits is used, when that was a while ago. Costs nothing. */
  checkLimits(): void;
  /** Aborts running jobs and resolves when they are queued again. */
  stop(): Promise<void>;
}
