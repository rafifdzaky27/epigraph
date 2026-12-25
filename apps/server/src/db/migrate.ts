import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './index';

/** `migrations/` lies next to `src/` in development and next to `dist/` in the container. */
const MIGRATIONS_DIR = join(
  import.meta.dirname,
  import.meta.filename.endsWith('.ts') ? '../..' : '..',
  'migrations',
);

/**
 * Applies the files `NNNN_name.sql` in order, each in its own transaction. Migrations only add, and a file
 * that was applied must never change. A newer database than the code is accepted, so that the previous
 * version can run after a rollback. Returns the names that were applied now.
 */
export const migrate = (db: Db, directory: string = MIGRATIONS_DIR): string[] => {
  db.exec(
    'CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT',
  );
  const known = new Map(
    db
      .prepare<[], { name: string; checksum: string }>('SELECT name, checksum FROM migrations')
      .all()
      .map((row) => [row.name, row.checksum]),
  );
  const applied: string[] = [];
  const files = readdirSync(directory)
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  for (const name of files) {
    const sql = readFileSync(join(directory, name), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const before = known.get(name);
    if (before === checksum) continue;
    if (before !== undefined) throw new Error(`Migration ${name} was changed after it was applied`);
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO migrations (name, checksum, applied_at) VALUES (?, ?, ?)').run(
        name,
        checksum,
        new Date().toISOString(),
      );
    }).immediate();
    applied.push(name);
  }
  return applied;
};
