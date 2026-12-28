import { createHash } from 'node:crypto';
import type { AiRequest } from '../ai/index';
import type { Db } from '../db/index';
import { aiJobError, JobError } from '../jobs/index';
import type { Services } from '../services';

/** More than this many unfinished texts at once means that something else is wrong. */
const MAX_KEPT = 8;

const kept = new WeakMap<Db, Map<string, unknown>>();

/**
 * Runs a long request and then `use`. When a limit or an outage stops `use`, for example during the check, the
 * next try of the job starts from the answer that was already paid for. The key is the whole request, so another
 * reading position asks again. A restart forgets the answers.
 */
export const withKeptAnswer = async <T>(
  { db, engine }: Pick<Services, 'db' | 'engine'>,
  request: AiRequest<T>,
  use: (answer: T) => Promise<void>,
): Promise<void> => {
  const answers = kept.get(db) ?? new Map<string, unknown>();
  kept.set(db, answers);
  const key = createHash('sha256').update(request.system).update('\0').update(request.prompt).digest('hex');
  let answer = answers.get(key) as T | undefined;
  answers.delete(key);
  if (answer === undefined) {
    const result = await engine.run(request);
    if (!result.ok) throw aiJobError(result);
    answer = result.data;
  }
  try {
    await use(answer);
  } catch (error) {
    const isAnswerFine =
      error instanceof JobError && error.reason !== null && !['bad_output', 'refused'].includes(error.reason);
    if (isAnswerFine) {
      answers.set(key, answer);
      const [oldest] = answers.keys();
      if (answers.size > MAX_KEPT && oldest) answers.delete(oldest);
    }
    throw error;
  }
};
