import type { AiEngine } from './ai/index';
import type { Config } from './config';
import type { Db } from './db/index';
import type { EventBus } from './events/index';
import type { FileStore } from './files/index';
import type { JobQueue } from './jobs/index';

/** Everything a module may need besides its arguments. Tests build it with `createTestServices`. */
export interface Services {
  config: Config;
  db: Db;
  engine: AiEngine;
  events: EventBus;
  files: FileStore;
  jobs: JobQueue;
}
