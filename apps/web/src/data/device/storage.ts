import {
  type EntityMap,
  type Id,
  LIBRARY_TYPES,
  type Op,
  type OpResult,
  type Rev,
  type ServerStatus,
  SYNC_TYPES,
  type SyncResponse,
  type SyncType,
} from '@epigraph/shared';
import Dexie, { type DexieOptions, type Table } from 'dexie';
import { PICTURE_CACHE, PICTURE_PATH } from '../../pwa/picture-cache';
import { applyOp } from '../apply-op';
import type { DeviceRows } from '../types';

/**
 * Everything the device stores. The server is the only source of truth, so all of it except `outbox` can be
 * thrown away and loaded again.
 *
 * Rows are kept once per scope: the library, and each book that was opened. Books of one series share cards
 * and mysteries, but the server answers for one book, and only a complete set per book can be compared with
 * its `visible` lists. Settings, series and books are stored in the library scope only.
 */
export type Scope = Id | typeof LIBRARY;
export const LIBRARY = '';

interface StoredRow {
  scope: Scope;
  type: SyncType;
  id: Id;
  data: EntityMap[SyncType];
}

interface StoredOp {
  seq: number;
  op: Op;
  /** The server's `rev` after it applied the operation. Null until then. */
  ackRev: Rev | null;
}

interface StoredValues {
  /** Shape of the stored rows, see `ROWS_VERSION`. */
  rowsVersion: number;
  status: ServerStatus;
  lastSyncAt: string;
}
type StoredValue = { [K in keyof StoredValues]: { key: K; value: StoredValues[K] } }[keyof StoredValues];

export interface Database extends Dexie {
  rows: Table<StoredRow, [Scope, SyncType, Id]>;
  revs: Table<{ scope: Scope; rev: Rev }, Scope>;
  outbox: Table<StoredOp, number, Omit<StoredOp, 'seq'>>;
  values: Table<StoredValue, keyof StoredValues>;
}

/** Raise it when a row in `@epigraph/shared` changes its shape. The device then loads all rows again. */
export const ROWS_VERSION = 1;

const OPEN_TIMEOUT_MS = 5000;

/**
 * Opens the database of one user. A change of the tables needs a new `version(n)` below the released ones,
 * which stay as they are. Unique indexes are avoided: Safari before 27.3 loses rows with them.
 */
export const openDatabase = async (userId: Id, options: DexieOptions = {}): Promise<Database> => {
  const db = new Dexie(`epigraph-${userId}`, { cache: 'disabled', ...options }) as Database;
  db.version(1).stores({
    rows: '[scope+type+id], type',
    revs: 'scope',
    outbox: '++seq',
    values: 'key',
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Safari can leave the request without any answer.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The database does not open')), OPEN_TIMEOUT_MS);
    });
    await Promise.race([prepare(db), timeout]);
  } catch (error) {
    db.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return db;
};

const prepare = async (db: Database): Promise<void> => {
  await db.open();
  await db.transaction('rw', db.rows, db.revs, db.values, async () => {
    const version = await readValue(db, 'rowsVersion');
    if (version === ROWS_VERSION) return;
    await db.rows.clear();
    await db.revs.clear();
    await db.values.put({ key: 'rowsVersion', value: ROWS_VERSION });
  });
};

/** The same database in memory, for browsers that refuse to store anything. It ends with the page. */
export const openInMemory = async (userId: Id): Promise<Database> => {
  const { IDBFactory, IDBKeyRange } = await import('fake-indexeddb');
  return openDatabase(userId, { indexedDB: new IDBFactory(), IDBKeyRange });
};

export const readValue = async <K extends keyof StoredValues>(
  db: Database,
  key: K,
): Promise<StoredValues[K] | undefined> => (await db.values.get(key))?.value as StoredValues[K] | undefined;

const rowsIn = (db: Database, scope: Scope, type?: SyncType) => {
  const start = type ? [scope, type] : [scope];
  // A shorter key comes before every longer one that starts with it.
  return db.rows.where('[scope+type+id]').between(start, [...start, Dexie.maxKey]);
};

const toMaps = (list: StoredRow[]): DeviceRows => {
  const rows = Object.fromEntries(SYNC_TYPES.map((type) => [type, new Map()])) as DeviceRows;
  for (const { type, id, data } of list) (rows[type] as Map<Id, EntityMap[SyncType]>).set(id, data);
  return rows;
};

const readRows = async (db: Database, scope: Scope): Promise<DeviceRows> =>
  toMaps([
    ...(await rowsIn(db, LIBRARY).toArray()),
    ...(scope === LIBRARY ? [] : await rowsIn(db, scope).toArray()),
  ]);

const isPending = (stored: StoredOp, rev: Rev) => stored.ackRev === null || stored.ackRev > rev;

/** A new row belongs only to the views that would also get it from the server. */
const concerns = (op: Op, scope: Scope, rows: DeviceRows): boolean => {
  if (op.type === 'note.add') return op.payload.bookId === scope;
  if (op.type !== 'mystery.add') return true;
  const series = rows.book.get(op.payload.bookId)?.seriesId ?? null;
  return op.payload.bookId === scope || (series !== null && rows.book.get(scope)?.seriesId === series);
};

export interface View {
  rows: DeviceRows;
  /** False until the first load is complete. */
  ready: boolean;
}

/** What the reader sees: the rows of the server with the operations on top that it has not answered with yet. */
export const readView = (db: Database, scope: Scope): Promise<View> =>
  db.transaction('r', db.rows, db.revs, db.outbox, async () => {
    const libraryRev = await db.revs.get(LIBRARY);
    const own = await db.revs.get(scope);
    const rows = await readRows(db, scope);
    const pending = (await db.outbox.orderBy('seq').toArray())
      .filter((stored) => isPending(stored, own?.rev ?? 0))
      .map((stored) => stored.op)
      .filter((op) => concerns(op, scope, rows));
    // The progress of another book in the library needs the chapters of that book.
    const others = new Set(
      pending.flatMap((op) =>
        'bookId' in op.payload && op.type.startsWith('read.') ? op.payload.bookId : [],
      ),
    );
    others.delete(scope);
    for (const bookId of others) {
      for (const { id, data } of await rowsIn(db, bookId, 'chapter').toArray()) {
        if (!rows.chapter.has(id)) rows.chapter.set(id, data as EntityMap['chapter']);
      }
    }
    const isUnknownBook = libraryRev !== undefined && scope !== LIBRARY && !rows.book.has(scope);
    return { rows: pending.reduce(applyOp, rows), ready: own !== undefined || isUnknownBook };
  });

/**
 * Takes what unticking hides out of the database itself, not only out of the view. A hidden chapter must
 * not stay on the device while it is offline.
 */
const removeHidden = async (db: Database, scope: Scope, unticks: Op[]): Promise<void> => {
  if (unticks.length === 0) return;
  const before = await readRows(db, scope);
  const after = unticks.reduce(applyOp, before);
  for (const type of SYNC_TYPES) {
    const target = isLibraryType(type) ? LIBRARY : scope;
    for (const [id, old] of before[type]) {
      const data = after[type].get(id);
      if (!data) await db.rows.delete([target, type, id]);
      else if (data !== old) await db.rows.put({ scope: target, type, id, data });
    }
  }
};

const isLibraryType = (type: SyncType) => (LIBRARY_TYPES as readonly SyncType[]).includes(type);
const isUntick = (op: Op) => op.type === 'read.untick';

export const storedScopes = async (db: Database): Promise<Map<Scope, Rev>> =>
  new Map((await db.revs.toArray()).map(({ scope, rev }) => [scope, rev]));

/** Stores one operation of the reader. It shows at once, because every view reads the outbox. */
export const addOp = (db: Database, op: Op): Promise<void> =>
  db.transaction('rw', db.rows, db.revs, db.outbox, async () => {
    await db.outbox.add({ op, ackRev: null });
    if (!isUntick(op)) return;
    for (const scope of (await storedScopes(db)).keys()) await removeHidden(db, scope, [op]);
  });

export const unsentOps = async (db: Database): Promise<Op[]> =>
  (await db.outbox.orderBy('seq').toArray()).filter((stored) => stored.ackRev === null).map(({ op }) => op);

/**
 * Notes the server's answers. An applied operation stays until its result has arrived with a sync, so that
 * nothing flickers. A rejected one is dropped, and loading everything again undoes its local effect.
 */
export const settleOps = (db: Database, rev: Rev, results: OpResult[]): Promise<void> =>
  db.transaction('rw', db.outbox, db.revs, async () => {
    const answers = new Map(results.map((result) => [result.opId, result.status]));
    for (const { seq, op } of await db.outbox.toArray()) {
      const answer = answers.get(op.opId);
      if (answer === 'applied') await db.outbox.update(seq, { ackRev: rev });
      if (answer === 'rejected') await db.outbox.delete(seq);
    }
    if (results.some((result) => result.status === 'rejected')) await loadAllAgain(db);
  });

const loadAllAgain = async (db: Database): Promise<void> => {
  await db.revs.toCollection().modify({ rev: 0 });
};

/** Removes the operations whose result every scope has received. */
export const forgetSettledOps = (db: Database): Promise<void> =>
  db.transaction('rw', db.outbox, db.revs, async () => {
    const oldest = Math.min(...(await storedScopes(db)).values());
    for (const stored of await db.outbox.toArray()) {
      if (!isPending(stored, oldest)) await db.outbox.delete(stored.seq);
    }
  });

/**
 * Stores the answer to `GET /api/sync?book=<scope>&since=<since>` and deletes everything the server no longer
 * lists. Returns false when the answer does not fit the stored state any more and has to be asked for again.
 */
export const storePull = (db: Database, scope: Scope, since: Rev, response: SyncResponse): Promise<boolean> =>
  db.transaction('rw', db.rows, db.revs, db.outbox, db.values, async () => {
    const { rev, upserts, visible } = response;
    const revs = await storedScopes(db);
    // Another window synced in the meantime.
    if ((revs.get(scope) ?? 0) !== since) return false;
    // The server counts from an older number after a restored backup, and may have lost operations too.
    if (rev < since) {
      await loadAllAgain(db);
      await db.outbox.toCollection().modify({ ackRev: null });
      return false;
    }
    await db.values.put({ key: 'status', value: response.status });

    const libraryRev = revs.get(LIBRARY) ?? 0;
    const libraryIsOlder = rev >= libraryRev;
    const wanted = (type: SyncType) => !isLibraryType(type) || libraryIsOlder;
    const scopeOf = (type: SyncType) => (isLibraryType(type) ? LIBRARY : scope);
    await db.rows.bulkPut(
      upserts
        .filter((row) => wanted(row.type))
        .map(({ type, id, data }) => ({ scope: scopeOf(type), type, id, data })),
    );
    for (const [type, ids] of Object.entries(visible ?? {}) as [SyncType, Id[]][]) {
      if (!wanted(type)) continue;
      const known = new Set(ids);
      const stored = await rowsIn(db, scopeOf(type), type).primaryKeys();
      await db.rows.bulkDelete(stored.filter(([, , id]) => !known.has(id)));
    }
    if (visible?.book && libraryIsOlder) {
      for (const stored of revs.keys()) {
        if (stored !== LIBRARY && stored !== scope && !visible.book.includes(stored)) {
          await dropScope(db, stored);
        }
      }
    }

    await db.revs.put({ scope, rev });
    // An answer for a book is complete for the library when it reaches back far enough.
    if (scope !== LIBRARY && since <= libraryRev && libraryIsOlder)
      await db.revs.put({ scope: LIBRARY, rev });

    // The answer may be older than an untick that is still waiting.
    const waiting = (await db.outbox.orderBy('seq').toArray()).filter((stored) => isPending(stored, rev));
    await removeHidden(db, scope, waiting.map((stored) => stored.op).filter(isUntick));
    return true;
  });

/** Forgets a book that the server does not know any more. */
export const dropScope = (db: Database, scope: Scope): Promise<void> =>
  db.transaction('rw', db.rows, db.revs, async () => {
    await rowsIn(db, scope).delete();
    await db.revs.delete(scope);
  });

/** Shows a new question before the next sync brings it. A row that is there already came with a newer sync. */
export const storeQuestion = (db: Database, data: EntityMap['question']): Promise<void> =>
  db.transaction('rw', db.rows, async () => {
    const isKnown = await db.rows.get([data.bookId, 'question', data.id]);
    if (!isKnown) await db.rows.put({ scope: data.bookId, type: 'question', id: data.id, data });
  });

const MAX_PICTURES = 500;

/**
 * Removes every stored picture that no row on the device shows, which covers unticked chapters, and the
 * oldest ones above the limit.
 */
export const sweepPictures = async (db: Database, storage: CacheStorage | undefined): Promise<void> => {
  if (!storage || !(await storage.has(PICTURE_CACHE))) return;
  const cache = await storage.open(PICTURE_CACHE);
  const requests = await cache.keys();
  const shown = new Set<string>();
  for (const { data } of await db.rows.where('type').anyOf('image', 'book').toArray()) {
    const pictures = 'files' in data ? [data] : 'cover' in data ? [data.cover, data.hero] : [];
    for (const id of pictures.flatMap((picture) => Object.values(picture?.files ?? {}))) {
      if (id) shown.add(PICTURE_PATH + id);
    }
  }
  const kept = requests.filter((request) => shown.has(new URL(request.url).pathname));
  const keep = new Set(kept.slice(-MAX_PICTURES));
  await Promise.all(requests.filter((request) => !keep.has(request)).map((request) => cache.delete(request)));
};
