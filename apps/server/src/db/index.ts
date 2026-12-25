import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Id, Rev } from '@epigraph/shared';
import Database from 'better-sqlite3';
import { holdsName } from './holds-name';

export { migrate } from './migrate';

export type Db = Database.Database;

/** Opens the database with the settings that survive a sudden power loss. `:memory:` is for tests. */
export const openDb = (path: string): Db => {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.function('holds_name', { deterministic: true }, (text, name) =>
    Number(holdsName(String(text), String(name))),
  );
  return db;
};

/** Runs `work` in one write transaction. Calls inside another transaction join it. */
export const transact = <T>(db: Db, work: () => T): T =>
  db.inTransaction ? work() : db.transaction(work).immediate();

export const currentRev = (db: Db, ownerId: Id): Rev =>
  db.prepare<[Id], number>('SELECT rev FROM users WHERE id = ?').pluck().get(ownerId) ?? 0;

/**
 * The next number of the owner's change counter. Take one per transaction and give it to every row the
 * transaction changes.
 */
export const nextRev = (db: Db, ownerId: Id): Rev => {
  const rev = db
    .prepare<[Id], number>('UPDATE users SET rev = rev + 1 WHERE id = ? RETURNING rev')
    .pluck()
    .get(ownerId);
  if (rev === undefined) throw new Error('Unknown owner');
  return rev;
};
