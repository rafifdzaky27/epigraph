import { type Id, newId, now } from '@epigraph/shared';
import type { Usage } from '../ai/index';
import { AI_LOGIC, modeOf } from '../ai-modes';
import type { Db } from '../db/index';

export interface Call {
  ownerId: Id;
  jobId: Id;
  bookId: Id | null;
  engine: string;
  /** An `AiTask`, or `drawing`, which has no count of tokens. */
  task: string;
  tier: 'main' | 'light';
  effort: string | null;
  /** Null when the call succeeded. */
  failure: string | null;
  usage: Usage | null;
  durationMs: number;
  /** What the engine then knew about its limits. */
  windows: readonly unknown[];
}

/** Writes down what one call used, for the limits and for the use of each book. */
export const recordCall = (db: Db, call: Call): void => {
  const { usage } = call;
  db.prepare(
    `INSERT INTO ai_calls
       (id, owner_id, job_id, engine, task, tier, failure, input_tokens, output_tokens, duration_ms, at,
        model, cache_read_tokens, cache_write_tokens, windows, book_id, ai_mode, ai_logic, effort)
     VALUES
       (:id, :ownerId, :jobId, :engine, :task, :tier, :failure, :input, :output, :durationMs, :at,
        :model, :cacheRead, :cacheWrite, :windows, :bookId, :mode, :logic, :effort)`,
  ).run({
    id: newId(),
    ownerId: call.ownerId,
    jobId: call.jobId,
    engine: call.engine,
    task: call.task,
    tier: call.tier,
    failure: call.failure,
    input: usage?.inputTokens ?? 0,
    output: usage?.outputTokens ?? 0,
    durationMs: usage?.durationMs ?? call.durationMs,
    at: now(),
    model: usage?.model ?? null,
    cacheRead: usage?.cacheReadTokens ?? 0,
    cacheWrite: usage?.cacheWriteTokens ?? 0,
    windows: call.windows.length > 0 ? JSON.stringify(call.windows) : null,
    bookId: call.bookId,
    mode: call.bookId && modeOf(db, call.bookId),
    logic: AI_LOGIC,
    effort: call.effort,
  });
};
