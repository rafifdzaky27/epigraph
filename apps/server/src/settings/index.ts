import { api, type Id, now, type ServerStatus } from '@epigraph/shared';
import { type App, route } from '../http/route';
import { aiStatus, ownUsage } from '../jobs/index';
import { kosyncStatus } from '../kosync/index';
import { painterOf, pictureQuota } from '../pictures/index';
import type { Services } from '../services';
import { backupStatus } from './backup';

const MAX_JOBS = 100;
const PAINTER_LIMITS_MS = 5 * 60_000;

/** Limits, queue, quota and the reading app connection. Part of every sync answer. Never waits for the AI. */
export const serverStatus = (services: Services, ownerId: Id): ServerStatus => {
  // Newer numbers follow as an event of their own.
  services.jobs.checkLimits();
  void painterOf(services)
    ?.refresh(PAINTER_LIMITS_MS)
    .then((isNew) => {
      if (isNew) services.events.publish(ownerId, { type: 'status' });
    });
  const backup = backupStatus(services);
  return {
    ai: aiStatus(services),
    own: ownUsage(services),
    pictures: pictureQuota(services, ownerId),
    kosync: kosyncStatus(services, ownerId),
    ...(backup && { backup }),
    jobs: services.jobs.list(ownerId).slice(0, MAX_JOBS),
    at: now(),
  };
};

export const settingsRoutes = (app: App, services: Services): void => {
  route(app, api.status, ({ ownerId }) => serverStatus(services, ownerId));
};
