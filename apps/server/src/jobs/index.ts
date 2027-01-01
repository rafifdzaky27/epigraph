import { api } from '@epigraph/shared';
import { type App, route } from '../http/route';
import type { Services } from '../services';

export { recordCall } from './calls';
export { aiStatus, hasManyPictures, leaveRoomThisWeek, ownUsage } from './engine-state';
export { createJobQueue } from './queue';
export {
  aiJobError,
  JobError,
  type JobHandler,
  type JobInput,
  type JobQueue,
  type JobRun,
  LAST_PRIORITY,
} from './types';

export const jobRoutes = (app: App, services: Services): void => {
  route(app, api.retryJob, ({ ownerId, params }) => services.jobs.retry(ownerId, params.id));
};
