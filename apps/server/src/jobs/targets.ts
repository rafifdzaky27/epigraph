import type { ErrorCode, Id, JobKind, ServerEvent } from '@epigraph/shared';
import { type Db, nextRev } from '../db/index';
import { touchInsteadOf } from '../pictures/ratings';

export interface TargetJob {
  owner_id: Id;
  kind: JobKind;
  chapter_id: Id | null;
  target_id: Id | null;
}

/** The column that shows the reader how the work of a job is going. */
const target = (job: TargetJob) => {
  if (job.kind === 'recap') {
    return {
      table: 'chapters',
      state: 'recap_state',
      error: 'recap_error',
      id: job.chapter_id,
      idle: 'none',
    };
  }
  if (job.kind === 'question') {
    return { table: 'questions', state: 'state', error: 'error', id: job.target_id, idle: 'failed' };
  }
  if (job.kind === 'picture_search' || job.kind === 'picture_generate') {
    return { table: 'picture_requests', state: 'state', error: 'error', id: job.target_id, idle: 'failed' };
  }
  return null;
};

/**
 * Keeps that column in step when a job does not finish, so that nothing shows "running" forever after an error,
 * a cancelled job or a power loss. A result that the handler already stored is left alone. Returns the event to
 * publish after the transaction.
 */
export const showOnTarget = (
  db: Db,
  job: TargetJob,
  state: 'queued' | 'failed' | 'cancelled',
  error: ErrorCode | null,
): ServerEvent | null => {
  const to = target(job);
  if (!to?.id) return null;
  const value = state === 'cancelled' ? to.idle : state;
  const from = state === 'failed' ? ['queued', 'running'] : ['queued', 'running', 'failed'];
  const shown = value === 'failed' ? (error ?? 'ai_cancelled') : null;
  const changed = db
    .prepare(
      `UPDATE ${to.table} SET ${to.state} = @value, ${to.error} = @shown
       WHERE id = @id AND owner_id = @owner AND ${to.state} IN (SELECT value FROM json_each(@from))
         AND (${to.state} <> @value OR ${to.error} IS NOT @shown)`,
    )
    .run({ value, shown, id: to.id, owner: job.owner_id, from: JSON.stringify(from) }).changes;
  if (changed === 0) return null;
  if (to.table === 'picture_requests') {
    // The picker asks again by itself, but the page with the disliked picture waits for a sync.
    const rev = touchInsteadOf(db, job.owner_id, to.id);
    return rev === null ? { type: 'picture_request', id: to.id } : { type: 'sync', rev };
  }
  const rev = nextRev(db, job.owner_id);
  db.prepare(`UPDATE ${to.table} SET rev = ? WHERE id = ?`).run(rev, to.id);
  return { type: 'sync', rev };
};
