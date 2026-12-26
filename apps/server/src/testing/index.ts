import { ApiError, type Id, type Job, newId, now, type ServerEvent } from '@epigraph/shared';
import { FakeEngine, type FakeEngineOptions } from '../ai/index';
import { createApp } from '../app';
import { ensureUser } from '../auth/index';
import { loadConfig } from '../config';
import { migrate, openDb } from '../db/index';
import { createEventBus } from '../events/index';
import { createFileStore } from '../files/index';
import type { JobInput, JobQueue } from '../jobs/index';
import type { Services } from '../services';

/** Remembers jobs instead of running them. */
export class RecordingQueue implements JobQueue {
  readonly added: (JobInput & { ownerId: Id })[] = [];
  readonly cancelled: string[] = [];
  readonly restarted: Id[] = [];

  enqueue(ownerId: Id, input: JobInput): Job {
    this.added.push({ ...input, ownerId });
    return {
      id: newId(),
      kind: input.kind,
      state: 'queued',
      bookId: input.bookId,
      chapterId: input.chapterId ?? null,
      targetId: input.targetId ?? null,
      attempts: 0,
      error: null,
      resumesAt: null,
      createdAt: now(),
    };
  }
  retry(): Job {
    throw new ApiError('not_found');
  }
  cancel(_ownerId: Id, dedupeKeys: string[]) {
    this.cancelled.push(...dedupeKeys);
  }
  restart(_ownerId: Id, bookIds: Id[]) {
    this.restarted.push(...bookIds);
  }
  list(): Job[] {
    return [];
  }
  start() {}
  wake() {}
  checkLimits() {}
  async stop() {}
}

export interface TestServices extends Services {
  engine: FakeEngine;
  jobs: RecordingQueue;
}

/**
 * Services on an empty in-memory database with one user, a fake engine and a recording queue. `published`
 * lists the events of that user. `app` answers requests as that user: `await app.request('/api/session')`.
 * Pass `dataDir` (a temporary folder) for tests that store files.
 */
export const createTestServices = (options: { engine?: FakeEngineOptions; dataDir?: string } = {}) => {
  const config = loadConfig({ DATA_DIR: options.dataDir ?? '/nonexistent/epigraph-test', GIT_SHA: 'test' });
  const db = openDb(':memory:');
  migrate(db);
  const services: TestServices = {
    config,
    db,
    engine: new FakeEngine(options.engine),
    events: createEventBus(),
    files: createFileStore(config.dataDir),
    jobs: new RecordingQueue(),
  };
  const user = ensureUser(db, 'reader@localhost', 'Reader');
  const published: ServerEvent[] = [];
  services.events.subscribe(user.id, (event) => published.push(event));
  return { services, db, ownerId: user.id, published, app: createApp(services) };
};
