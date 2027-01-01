import {
  type Book,
  type BookText,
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
import { BOOK_PICTURE_CACHE, BOOK_PICTURE_PATH, PICTURE_CACHE, PICTURE_PATH } from '../../pwa/picture-cache';
import { applyOp } from '../apply-op';
import type { DeviceRows } from '../types';
import { textOf } from './refused';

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

/** One operation of the reader on its way to the server. */
export interface WaitingOp {
  op: Op;
  /** The server's `rev` after it applied the operation. Null until then. */
  ackRev: Rev | null;
  /** The server did not take it. It stays here only for the text in it. */
  refused?: true;
}
type StoredOp = WaitingOp & { seq: number };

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
  outbox: Table<StoredOp, number, WaitingOp>;
  values: Table<StoredValue, keyof StoredValues>;
  /** The text of each book that was opened, for the reading screen. */
  texts: Table<BookText, Id>;
}

/**
 * Raise it when a row in `@epigraph/shared` changes its shape. The device then loads all rows again. The old
 * ones stay readable until then, so `completeRows` has to add what they lack.
 */
export const ROWS_VERSION = 4;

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
  db.version(2).stores({ texts: 'bookId, [bookId+version]' });
  await openAgain(db);
  return db;
};

/** Opens a database whose connection is closed or lost. */
export const openAgain = async (db: Database): Promise<void> => {
  db.close();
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
};

/** Dexie wraps the errors of the browser, and a bulk write collects them. */
const namesOf = (error: unknown): string[] => {
  const {
    name = '',
    inner,
    failures,
  } = (error ?? {}) as {
    name?: string;
    inner?: unknown;
    failures?: unknown[];
  };
  const parts = [inner, ...(Array.isArray(failures) ? failures : [])].filter(Boolean);
  return [name, ...parts.flatMap(namesOf)];
};

export const isDiskFull = (error: unknown): boolean => namesOf(error).includes('QuotaExceededError');

const LOST = new Set([
  'AbortError',
  'DatabaseClosedError',
  'InvalidStateError',
  'OpenFailedError',
  'PrematureCommitError',
  'TransactionInactiveError',
  'UnknownError',
]);
/** The connection is gone or the browser failed. Opening the database again can help. */
export const isConnectionLost = (error: unknown): boolean => namesOf(error).some((name) => LOST.has(name));

const prepare = async (db: Database): Promise<void> => {
  await db.open();
  try {
    await db.transaction('rw', db.revs, db.values, async () => {
      const isOld = (await readValue(db, 'rowsVersion')) !== ROWS_VERSION;
      if (isOld || !(await readValue(db, 'lastSyncAt'))) await loadAllAgain(db);
      if (isOld) await db.values.put({ key: 'rowsVersion', value: ROWS_VERSION });
    });
  } catch (error) {
    // Without space the next start does it. A new database is of no use without space.
    if (!isDiskFull(error) || (await db.revs.count()) === 0) throw error;
  }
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

const isUntick = (op: Op) => op.type === 'read.untick';

/**
 * Adds what rows of an older `ROWS_VERSION` lack. Version 1 did not tell which chapters the names and the
 * summary of a card need. Every read chapter may be one of them, so unticking any chapter hides these cards
 * until the server has answered.
 */
const completeRows = (rows: DeviceRows, unticks: Op[]): DeviceRows => {
  for (const [id, book] of rows.book) {
    if (book.story === undefined) rows.book.set(id, { ...(book as Book), story: null });
  }
  const old = [...rows.card].filter(([, card]) => !card.textDeps);
  if (old.length === 0) return rows;
  const read = [...rows.chapter.values()].filter((chapter) => chapter.read).map((chapter) => chapter.id);
  // The stored rows of these are unread already, but the old version left the names on the cards.
  const unticked = unticks.flatMap((op) => (op.type === 'read.untick' ? op.payload.chapterIds : []));
  const all = [...new Set([...read, ...unticked])];
  const textDeps = { name: all, aliases: all, summary: all };
  for (const [id, card] of old) rows.card.set(id, { ...card, textDeps });
  return rows;
};

/** `unticks` are the ones that will be applied to the rows. */
const readRows = async (db: Database, scope: Scope, unticks: Op[]): Promise<DeviceRows> =>
  completeRows(
    toMaps([
      ...(await rowsIn(db, LIBRARY).toArray()),
      ...(scope === LIBRARY ? [] : await rowsIn(db, scope).toArray()),
    ]),
    unticks,
  );

export const isPending = ({ ackRev, refused }: WaitingOp, rev: Rev): boolean =>
  !refused && (ackRev === null || ackRev > rev);

/** A new row belongs only to the views that would also get it from the server. */
const concerns = (op: Op, scope: Scope, rows: DeviceRows): boolean => {
  if (op.type === 'note.add' || op.type === 'place.save' || op.type === 'bookmark.add') {
    return op.payload.bookId === scope;
  }
  if (op.type !== 'mystery.add') return true;
  const series = rows.book.get(op.payload.bookId)?.seriesId ?? null;
  return op.payload.bookId === scope || (series !== null && rows.book.get(scope)?.seriesId === series);
};

/** The outbox and what could not be stored in it. Both hold the same operation for a moment when it could. */
export const readOutbox = async (db: Database, held: WaitingOp[]): Promise<WaitingOp[]> => {
  const stored = await db.outbox.orderBy('seq').toArray();
  const known = new Set(stored.map(({ op }) => op.opId));
  return [...stored, ...held.filter(({ op }) => !known.has(op.opId))];
};

export interface View {
  rows: DeviceRows;
  /** False until the first load is complete. */
  ready: boolean;
}

/**
 * What the reader sees: the rows of the server with the operations on top that it has not answered with yet.
 * `held` are the ones that could not be stored.
 */
export const readView = (db: Database, scope: Scope, held: WaitingOp[]): Promise<View> =>
  db.transaction('r', db.rows, db.revs, db.outbox, async () => {
    const libraryRev = await db.revs.get(LIBRARY);
    const own = await db.revs.get(scope);
    const waiting = (await readOutbox(db, held))
      .filter((stored) => isPending(stored, own?.rev ?? 0))
      .map((stored) => stored.op);
    const rows = await readRows(db, scope, waiting.filter(isUntick));
    const pending = waiting.filter((op) => concerns(op, scope, rows));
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
 * not stay on the device while it is offline. Gives back the rows that only lose a part, still to be stored.
 */
const removeHidden = async (db: Database, scope: Scope, unticks: Op[]): Promise<StoredRow[]> => {
  if (unticks.length === 0) return [];
  const before = await readRows(db, scope, unticks);
  const after = unticks.reduce(applyOp, before);
  const gone: [Scope, SyncType, Id][] = [];
  const changed: StoredRow[] = [];
  for (const type of SYNC_TYPES) {
    const target = isLibraryType(type) ? LIBRARY : scope;
    for (const [id, old] of before[type]) {
      const data = after[type].get(id);
      if (!data) gone.push([target, type, id]);
      else if (data !== old) changed.push({ scope: target, type, id, data });
    }
  }
  await db.rows.bulkDelete(gone);
  return changed;
};

const isLibraryType = (type: SyncType) => (LIBRARY_TYPES as readonly SyncType[]).includes(type);

export const storedScopes = async (db: Database): Promise<Map<Scope, Rev>> =>
  new Map((await db.revs.toArray()).map(({ scope, rev }) => [scope, rev]));

/** Stores operations of the reader. They show at once, because every view reads the outbox. */
export const addOps = (db: Database, ops: WaitingOp[]): Promise<void> =>
  db.transaction('rw', db.rows, db.revs, db.outbox, async () => {
    for (const { op } of ops) {
      if (op.type !== 'place.save') continue;
      const { bookId } = op.payload;
      // Hours of reading without a connection need only the last place.
      await db.outbox
        .filter(
          (old) => old.ackRev === null && old.op.type === 'place.save' && old.op.payload.bookId === bookId,
        )
        .delete();
    }
    await db.outbox.bulkAdd(ops);
    const unticks = ops.map(({ op }) => op).filter(isUntick);
    if (unticks.length === 0) return;
    for (const scope of (await storedScopes(db)).keys()) {
      await db.rows.bulkPut(await removeHidden(db, scope, unticks));
    }
  });

/**
 * Hides what an untick hides although the untick itself could not be stored. Deleting works on a full disk,
 * and it may make enough room for the rows that only lose a part. If not, cards and mysteries among them are
 * missing until the next sync. When the untick never reaches the server, the missing date of the last sync
 * brings everything back after the next start.
 */
export const hideUnstored = async (db: Database, op: Op): Promise<void> => {
  const changed = await db.transaction('rw', db.rows, db.revs, db.values, async () => {
    const rows: StoredRow[] = [];
    await db.values.delete('lastSyncAt');
    for (const scope of (await storedScopes(db)).keys()) rows.push(...(await removeHidden(db, scope, [op])));
    const removable = rows.filter(({ type }) => type !== 'chapter' && !isLibraryType(type));
    await db.rows.bulkDelete(removable.map(({ scope, type, id }) => [scope, type, id]));
    return rows;
  });
  await db.rows.bulkPut(changed);
};

export const unsentOps = async (db: Database, held: WaitingOp[]): Promise<Op[]> =>
  (await readOutbox(db, held))
    .filter(({ ackRev, refused }) => ackRev === null && !refused)
    .map(({ op }) => op);

/** The reader has seen the text of a refused operation. */
export const forgetRefused = async (db: Database, opId: Id): Promise<void> => {
  await db.outbox.filter(({ op, refused }) => refused === true && op.opId === opId).delete();
};

/** Puts the rows of a view into an empty database. The next sync replaces them. */
export const copyView = (db: Database, scope: Scope, rows: DeviceRows): Promise<void> =>
  db.transaction('rw', db.rows, db.revs, async () => {
    for (const type of SYNC_TYPES) {
      if (scope === LIBRARY && !isLibraryType(type)) continue;
      const target = isLibraryType(type) ? LIBRARY : scope;
      await db.rows.bulkPut([...rows[type]].map(([id, data]) => ({ scope: target, type, id, data })));
    }
    await db.revs.bulkPut([LIBRARY, scope].map((stored) => ({ scope: stored, rev: 0 })));
  });

/**
 * What stays of an operation after the server's answer, or null for nothing. An applied one stays until its
 * result has arrived with a sync, so that nothing flickers. A rejected one stays only for text in it.
 */
const settled = (waiting: WaitingOp, rev: Rev, results: OpResult[]): WaitingOp | null => {
  const answer = results.find((result) => result.opId === waiting.op.opId)?.status;
  if (answer === 'applied') return { ...waiting, ackRev: rev };
  if (answer === 'rejected') return textOf(waiting.op) ? { ...waiting, refused: true } : null;
  return waiting;
};

export const settleHeld = (held: WaitingOp[], rev: Rev, results: OpResult[]): WaitingOp[] =>
  held.flatMap((waiting) => settled(waiting, rev, results) ?? []);

/** Notes the server's answers. After a rejection, loading everything again undoes the local effect. */
export const settleOps = (db: Database, rev: Rev, results: OpResult[]): Promise<void> =>
  db.transaction('rw', db.outbox, db.revs, async () => {
    for (const stored of await db.outbox.toArray()) {
      const next = settled(stored, rev, results);
      if (!next) await db.outbox.delete(stored.seq);
      else if (next !== stored) await db.outbox.update(stored.seq, next);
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
      if (!stored.refused && !isPending(stored, oldest)) await db.outbox.delete(stored.seq);
    }
  });

/**
 * Stores the answer to `GET /api/sync?book=<scope>&since=<since>` and deletes everything the server no longer
 * lists. Returns false when the answer does not fit the stored state any more and has to be asked for again.
 */
export const storePull = (db: Database, scope: Scope, since: Rev, response: SyncResponse): Promise<boolean> =>
  db.transaction('rw', [db.rows, db.revs, db.outbox, db.values, db.texts], async () => {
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
      const { book } = visible;
      const texts = await db.texts.toCollection().primaryKeys();
      await db.texts.bulkDelete(texts.filter((id) => !book.includes(id)));
    }

    // An answer for a book is complete for the library when it reaches back far enough.
    const isForLibrary = scope !== LIBRARY && since <= libraryRev && libraryIsOlder;
    for (const answered of isForLibrary ? [scope, LIBRARY] : [scope]) {
      // Every write makes all screens read their rows again.
      if (revs.get(answered) !== rev) await db.revs.put({ scope: answered, rev });
    }

    // The answer may be older than an untick that is still waiting.
    const waiting = (await db.outbox.orderBy('seq').toArray()).filter((stored) => isPending(stored, rev));
    const unticks = waiting.map((stored) => stored.op).filter(isUntick);
    await db.rows.bulkPut(await removeHidden(db, scope, unticks));
    await forgetSettledOps(db);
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

export const readText = (db: Database, bookId: Id): Promise<BookText | undefined> => db.texts.get(bookId);

export const storeText = async (db: Database, text: BookText): Promise<void> => {
  await db.texts.put(text);
};

/** Removes the pictures of texts that are not on the device any more. */
export const sweepBookPictures = async (db: Database, storage: CacheStorage): Promise<void> => {
  if (!(await storage.has(BOOK_PICTURE_CACHE))) return;
  const texts = (await db.texts.orderBy('[bookId+version]').keys()) as unknown as [Id, number][];
  const kept = texts.map(([bookId, version]) => `${BOOK_PICTURE_PATH}${bookId}/${version}/`);
  const cache = await storage.open(BOOK_PICTURE_CACHE);
  const gone = (await cache.keys()).filter(({ url }) => {
    const { pathname } = new URL(url);
    return !kept.some((start) => pathname.startsWith(start));
  });
  await Promise.all(gone.map((request) => cache.delete(request)));
};

/** Thumbnails and large pictures of several long books. The browser says itself when the disk is full. */
const MAX_PICTURES = 4000;

/** The addresses of all pictures that rows on the device show, or null before the first sync. */
export const shownPictures = async (db: Database): Promise<Set<string> | null> => {
  if (!(await db.revs.get(LIBRARY))) return null;
  const shown = new Set<string>();
  for (const { data } of await db.rows.where('type').anyOf('image', 'book').toArray()) {
    const pictures = 'files' in data ? [data] : 'cover' in data ? [data.cover, data.spine, data.hero] : [];
    for (const id of pictures.flatMap((picture) => Object.values(picture?.files ?? {}))) {
      if (id) shown.add(PICTURE_PATH + id);
    }
  }
  return shown;
};

/**
 * The pictures to load before somebody looks at them, so that they are there without a connection: covers, the
 * main pictures of cards, the pictures in recaps, and then a thumbnail of every other one.
 */
export const wantedPictures = async (db: Database): Promise<string[]> => {
  const first = new Set<Id>();
  const thumbs: string[] = [];
  const large: string[] = [];
  const rowsOf = async <T extends SyncType>(type: T) =>
    (await db.rows.where('type').equals(type).toArray()).map(({ data }) => data as EntityMap[T]);
  const want = (files: EntityMap['image']['files'], isLarge: boolean) => {
    if (files.thumb) thumbs.push(PICTURE_PATH + files.thumb);
    if (isLarge && files.screen) large.push(PICTURE_PATH + files.screen);
  };
  for (const { cover, spine, hero } of await rowsOf('book')) {
    for (const picture of [cover, spine, hero]) if (picture) want(picture.files, true);
  }
  for (const { heroImageId } of await rowsOf('card')) if (heroImageId) first.add(heroImageId);
  for (const { body } of await rowsOf('recap')) {
    for (const block of body?.blocks ?? []) if (block.type === 'picture') first.add(block.imageId);
  }
  for (const image of await rowsOf('image')) want(image.files, first.has(image.id));
  return [...new Set([...thumbs, ...large])];
};

/** Removes the stored pictures of unticked chapters, and the oldest ones above the limit. */
export const sweepPictures = async (storage: CacheStorage, shown: Set<string>): Promise<void> => {
  if (!(await storage.has(PICTURE_CACHE))) return;
  const cache = await storage.open(PICTURE_CACHE);
  const requests = await cache.keys();
  const kept = requests.filter((request) => shown.has(new URL(request.url).pathname));
  const keep = new Set(kept.slice(-MAX_PICTURES));
  await Promise.all(requests.filter((request) => !keep.has(request)).map((request) => cache.delete(request)));
};
