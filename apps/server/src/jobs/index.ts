import {
  type AiFailureReason,
  api,
  type ErrorCode,
  type Id,
  type Job,
  type JobKind,
  type Timestamp,
} from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { Services } from '../services';

export interface JobInput {
  kind: JobKind;
  bookId: Id | null;
  chapterId?: Id;
  /** The question or picture request the job works for. */
  targetId?: Id;
  /** Reading order, for recaps. */
  ord?: number;
  /** While a job with the same key is unfinished, `enqueue` returns that job. */
  dedupeKey: string;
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
  /** Aborted when the server stops. The job is queued again. */
  signal: AbortSignal;
}

/**
 * Throw this from a handler to say how the job ends. `usage_limit` and `login_required` pause all AI jobs,
 * `temporary`, `timed_out` and `bad_output` are tried again, and everything else fails at once.
 */
export class JobError extends Error {
  readonly code: ErrorCode;
  readonly retry: boolean;
  readonly pauseUntil: Timestamp | null;
  readonly reason: AiFailureReason | null;

  constructor(
    code: ErrorCode,
    options: { retry?: boolean; pauseUntil?: Timestamp | null; reason?: AiFailureReason } = {},
  ) {
    super(code);
    this.name = 'JobError';
    this.code = code;
    this.retry = options.retry ?? false;
    this.pauseUntil = options.pauseUntil ?? null;
    this.reason = options.reason ?? null;
  }
}

/** Handlers can run twice after a power loss, so they publish their result in one transaction. */
export type JobHandler = (run: JobRun, services: Services) => Promise<void>;

export interface JobQueue {
  /** Adds a job. Safe inside a transaction: the worker looks for it only after `wake`. */
  enqueue(ownerId: Id, input: JobInput): Job;
  /** Queues a failed job again. Throws not_found or conflict. */
  retry(ownerId: Id, jobId: Id): Job;
  /** Stops waiting jobs, for example recaps of chapters that were unticked. */
  cancel(ownerId: Id, dedupeKeys: string[]): void;
  /** Unfinished and failed jobs in the order they will run. */
  list(ownerId: Id): Job[];
  /** Starts the worker. Jobs that were running at the last stop are queued again. */
  start(handlers: Record<JobKind, JobHandler>): void;
  /** Tells the worker to look for work now. */
  wake(): void;
  /** Aborts running jobs and resolves when they are queued again. */
  stop(): Promise<void>;
}

/** One slot is reserved for questions, so that they never wait behind recaps. */
export const createJobQueue = (_services: Omit<Services, 'jobs'>): JobQueue => ({
  enqueue: () => notImplemented('jobs enqueue'),
  retry: () => notImplemented('jobs retry'),
  cancel: () => notImplemented('jobs cancel'),
  list: () => notImplemented('jobs list'),
  start: () => undefined,
  wake: () => undefined,
  stop: async () => undefined,
});

export const jobRoutes = (app: App, services: Services): void => {
  route(app, api.retryJob, ({ ownerId, params }) => services.jobs.retry(ownerId, params.id));
};
