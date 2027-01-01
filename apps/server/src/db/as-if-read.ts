import { type Id, now } from '@epigraph/shared';
import type { Statement } from 'better-sqlite3';
import type { Db } from './index';

/**
 * SQL that is true for the chapter that the reader comes to next: the first one after the last ticked one.
 * `chapter` is the alias of a row of `chapters`.
 */
export const isNextChapterSql = (chapter: string): string => `(
  ${chapter}.included = 1
  AND ${chapter}.id = (
    SELECT later.id FROM chapters later
    WHERE later.book_id = ${chapter}.book_id AND later.included = 1 AND later.ord > (
      SELECT max(done.ord) FROM chapters done
      JOIN reads r ON r.chapter_id = done.id AND r.owner_id = done.owner_id
      WHERE done.book_id = ${chapter}.book_id AND done.included = 1)
    ORDER BY later.ord LIMIT 1)
)`;

/** True while this chapter is the next one. */
export const isNextChapter = (db: Db, ownerId: Id, chapterId: Id): boolean =>
  db
    .prepare<[Id, Id]>(
      `SELECT 1 FROM chapters ch WHERE ch.owner_id = ? AND ch.id = ? AND ${isNextChapterSql('ch')}`,
    )
    .get(ownerId, chapterId) !== undefined;

/**
 * The same database for one job that prepares the next chapter. Whatever goes through it sees that chapter as
 * ticked, so the whole pipeline works as usual, and everything it stores depends on the chapter. Everybody else
 * sees only the real ticks, and with them nothing of what was prepared.
 *
 * The tick exists only inside a transaction that takes it away again at its end. SQLite calls are synchronous
 * here, so nothing can run in between, and a power loss leaves nothing behind. It is not set any more once another
 * chapter is the next one. Then the job ends like that of an unticked chapter.
 */
export const asIfRead = (db: Db, ownerId: Id, chapterId: Id): Db => {
  const add = db.prepare(
    `INSERT INTO reads (owner_id, chapter_id, at)
     SELECT ch.owner_id, ch.id, @at FROM chapters ch
     WHERE ch.id = @chapterId AND ch.owner_id = @ownerId AND ${isNextChapterSql('ch')}`,
  );
  const remove = db.prepare('DELETE FROM reads WHERE owner_id = ? AND chapter_id = ?');
  /** How many transactions and savepoints are open in here. */
  let depth = 0;
  let isAdded = false;
  const begin = () => {
    isAdded = add.run({ ownerId, chapterId, at: now() }).changes > 0;
  };
  const end = () => {
    if (isAdded) remove.run(ownerId, chapterId);
    isAdded = false;
  };

  const inside = <T>(work: () => T): T => {
    depth += 1;
    try {
      if (depth > 1) return work();
      begin();
      const result = work();
      end();
      return result;
    } finally {
      depth -= 1;
      // After an error the transaction has taken the tick away.
      if (depth === 0) isAdded = false;
    }
  };
  /** Nothing is written, so there is nothing to keep and the disk does not have to wait. */
  const reading = <T>(work: () => T): T => {
    db.exec('SAVEPOINT as_if_read');
    try {
      return inside(work);
    } finally {
      db.exec('ROLLBACK TO as_if_read');
      db.exec('RELEASE as_if_read');
    }
  };
  const run = <T>(isReadonly: boolean, work: () => T): T => {
    if (depth > 0) return work();
    return isReadonly ? reading(work) : db.transaction(() => inside(work)).immediate();
  };

  const statement = (real: Statement): Statement => {
    const own: Statement = new Proxy(real, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        if (key === 'iterate') throw new Error('A job that prepares a chapter cannot iterate');
        return (...args: unknown[]) => {
          const call = () => Reflect.apply(value, target, args);
          const result =
            key === 'get' || key === 'all' || key === 'run' ? run(target.readonly, call) : call();
          return result === target ? own : result;
        };
      },
    });
    return own;
  };

  /** `withOnly` opens a savepoint of its own and takes ticks away in it. */
  const exec = (sql: string) => {
    if (/^SAVEPOINT\b/.test(sql)) {
      db.exec(sql);
      depth += 1;
      if (depth === 1) begin();
    } else if (/^RELEASE\b/.test(sql)) {
      if (depth === 1) end();
      depth -= 1;
      db.exec(sql);
    } else if (/^ROLLBACK TO\b/.test(sql)) {
      db.exec(sql);
      if (depth === 1) isAdded = false;
    } else {
      run(false, () => db.exec(sql));
    }
    return own;
  };
  const transaction = (work: (...args: unknown[]) => unknown) =>
    db.transaction((...args: unknown[]) => inside(() => work(...args)));

  const own: Db = new Proxy(db, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => statement(target.prepare(sql));
      if (key === 'exec') return exec;
      if (key === 'transaction') return transaction;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return own;
};
