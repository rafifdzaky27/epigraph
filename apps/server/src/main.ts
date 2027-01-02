import { join } from 'node:path';
import type { JobKind } from '@epigraph/shared';
import { serve } from '@hono/node-server';
import { createEngines } from './ai/index';
import { createApp } from './app';
import { loadConfig } from './config';
import { migrate, openDb } from './db/index';
import { createEventBus } from './events/index';
import { createFileStore } from './files/index';
import { createJobQueue, type JobHandler } from './jobs/index';
import { CodexPainter } from './pictures/codex';
import {
  planSpines,
  resumePictureWork,
  runBookImagesJob,
  runGenerateJob,
  runRecapPicturesJob,
  runSearchJob,
  runSpineJob,
} from './pictures/index';
import {
  completeClues,
  planNextChapter,
  planOutdated,
  planTies,
  resumeReviews,
  resumeStories,
  runQuestionJob,
  runRecapJob,
  withNextChapter,
} from './pipeline/index';
import { watchLimits } from './push/index';
import type { Services } from './services';
import { serveWeb } from './web';

const handlers: Record<JobKind, JobHandler> = {
  question: runQuestionJob,
  recap: withNextChapter(runRecapJob),
  recap_pictures: withNextChapter(runRecapPicturesJob),
  picture_search: runSearchJob,
  picture_generate: runGenerateJob,
  book_images: runBookImagesJob,
  book_spine: runSpineJob,
};

const config = loadConfig();
const db = openDb(join(config.dataDir, 'epigraph.db'));
const applied = migrate(db);
if (applied.length > 0) console.log(`Applied ${applied.join(', ')}`);

const { codex, ...engines } = createEngines(config.ai);
const base = {
  config,
  db,
  ...engines,
  painter: codex && config.pictures.codex && new CodexPainter(codex, config.pictures.codex),
  events: createEventBus(),
  files: createFileStore(config.dataDir),
};
const services: Services = { ...base, jobs: createJobQueue(base) };
const app = createApp(services);
serveWeb(app);
await resumePictureWork(services);
completeClues(db);
resumeReviews(services);
planTies(services);
planOutdated(services);
planNextChapter(services);
resumeStories(services);
planSpines(services);
services.jobs.start(handlers);
watchLimits(services);

const cleanUp = () => services.files.cleanUp(db).catch((error) => console.error(error));
void cleanUp();
setInterval(cleanUp, 24 * 60 * 60 * 1000).unref();

if (config.auth.mode === 'access' && config.auth.syncAudience === null) {
  console.log('ACCESS_SYNC_AUDIENCE is empty, so only the sync key protects /kosync');
}

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (address) => {
  console.log(`Epigraph ${config.version} on http://${config.host}:${address.port}`);
});

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  server.close();
  await services.jobs.stop();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
