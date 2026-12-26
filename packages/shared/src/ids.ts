import { uuidv7 } from 'uuidv7';
import { z } from 'zod';

/** Every row id is a UUIDv7 string, created by whoever creates the row. */
export const Id = z.uuidv7();
export type Id = z.infer<typeof Id>;

export const newId = (): Id => uuidv7();

/** Where a book stands in its series. A novella between two books has a place such as 2.5, a prequel one below 1. */
export const SeriesPlace = z.number().min(0).max(9999).multipleOf(0.01);

/** ISO 8601 in UTC, for example 2026-01-31T09:30:00.000Z. */
export const Timestamp = z.iso.datetime();
export type Timestamp = z.infer<typeof Timestamp>;

/**
 * Why an AI call failed. `usage_limit` and `login_required` pause all AI jobs. `temporary` and `timed_out`
 * are worth a retry, and so is `bad_output` once.
 */
export const AI_FAILURE_REASONS = [
  'usage_limit',
  'login_required',
  'access_denied',
  'temporary',
  'refused',
  'bad_output',
  'bad_request',
  'timed_out',
  'cancelled',
] as const;
export const AiFailureReason = z.enum(AI_FAILURE_REASONS);
export type AiFailureReason = z.infer<typeof AiFailureReason>;

export const now = (): Timestamp => new Date().toISOString();
