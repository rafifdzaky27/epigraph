import { notImplemented } from '../http/not-implemented';
import type { JobHandler } from '../jobs/index';

/**
 * Handles `recap`: prompt from the chapter and the visible knowledge, one AI call, quote check, audit, one
 * more try for flagged parts, then `publishRecap`. Updates `chapters.recap_state` as it goes.
 */
export const runRecapJob: JobHandler = async () => notImplemented('pipeline recap');
