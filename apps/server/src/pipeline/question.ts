import { api, type Id, type Question } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import { type App, route } from '../http/route';
import type { JobHandler } from '../jobs/index';
import type { Services } from '../services';

/** Stores the question and queues its job. The same id twice returns the first one. Throws nothing_read. */
export const askQuestion = (
  _services: Services,
  _ownerId: Id,
  _input: { id: Id; bookId: Id; text: string },
): Question => notImplemented('pipeline askQuestion');

/** Handles `question`: find passages, one AI call, quote check, audit, then store the answer and its deps. */
export const runQuestionJob: JobHandler = async () => notImplemented('pipeline question');

export const questionRoutes = (app: App, services: Services): void => {
  route(app, api.ask, ({ ownerId, body }) => askQuestion(services, ownerId, body));
};
