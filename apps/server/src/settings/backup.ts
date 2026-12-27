import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { BackupStatus, Timestamp } from '@epigraph/shared';
import type { Services } from '../services';

const HOUR = 60 * 60_000;
/** One night, the random delay of the timer and all its retries. */
const BACKUP_MS = 28 * HOUR;
/** One week and a day. */
const TEST_MS = 8 * 24 * HOUR;

/**
 * Whether the backups work. They run outside the container, and `backup.sh` and `restore.sh test` touch a file in
 * the data folder at the end of a good run. So a failure and a timer that never ran look the same: too old.
 */
export const backupStatus = (
  { config, db }: Pick<Services, 'config' | 'db'>,
  at = Date.now(),
): BackupStatus | undefined => {
  if (config.auth.mode !== 'access') return undefined;
  const doneAt = (file: string): Timestamp | null =>
    statSync(join(config.dataDir, file), { throwIfNoEntry: false })?.mtime.toISOString() ?? null;
  // Before the first run the time counts from the installation.
  const installedAt = db.prepare<[], Timestamp | null>('SELECT min(created_at) FROM users').pluck().get();
  const isLate = (time: Timestamp | null, after: number) => {
    const from = time ?? installedAt;
    return from != null && at - Date.parse(from) > after;
  };
  const lastAt = doneAt('backup-ok');
  if (isLate(lastAt, BACKUP_MS)) return { state: 'late', lastAt };
  return { state: isLate(doneAt('backup-test-ok'), TEST_MS) ? 'untested' : 'ok', lastAt };
};
