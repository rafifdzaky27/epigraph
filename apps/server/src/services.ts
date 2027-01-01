import type { AiEngine } from './ai/index';
import type { Config } from './config';
import type { Db } from './db/index';
import type { EventBus } from './events/index';
import type { FileStore } from './files/index';
import type { JobQueue } from './jobs/index';
import type { Painter } from './pictures/painter';

/** Everything a module may need besides its arguments. Tests build it with `createTestServices`. */
export interface Services {
  config: Config;
  db: Db;
  /** Writes recaps and answers questions. */
  engine: AiEngine;
  /** Orders drawings and checks them. Without it `engine` does that too. Fan art is judged by `engine`. */
  drawingEngine?: AiEngine;
  /** Draws with an account of its own. Without it, `config.pictures.cloudflare` draws, if anything does. */
  painter?: Painter | null;
  events: EventBus;
  files: FileStore;
  jobs: JobQueue;
  /**
   * Only in a job that prepares the next chapter. There `db` sees that chapter as ticked, and this is the database as
   * everybody else sees it. Whatever changes what the reader has already goes through this one.
   */
  shownDb?: Db;
}

/** The AI that orders drawings and checks them. */
export const drawingEngineOf = (services: Pick<Services, 'engine' | 'drawingEngine'>): AiEngine =>
  services.drawingEngine ?? services.engine;
