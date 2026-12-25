import {
  ApiError,
  api,
  type Id,
  MAX_OPS_PER_REQUEST,
  newId,
  now,
  type Op,
  type OpInput,
  type Question,
  type Rev,
  type ServerStatus,
  Session,
} from '@epigraph/shared';
import Dexie, { liveQuery } from 'dexie';
import { holdUpdates } from '../../pwa/busy';
import { PICTURE_CACHE } from '../../pwa/picture-cache';
import type { Request } from '../api';
import type { ConnectionState } from '../types';
import {
  addOp,
  type Database,
  dropScope,
  forgetSettledOps,
  LIBRARY,
  openDatabase,
  openInMemory,
  readValue,
  readView,
  type Scope,
  settleOps,
  storedScopes,
  storePull,
  storeQuestion,
  sweepPictures,
  unsentOps,
  type View,
} from './storage';
import { createValue, oneAtATime, type Readable } from './value';

/** What a device needs from its browser. Tests pass their own. */
export interface DeviceOptions {
  request: Request;
  /** Remembers who is signed in, so that the app opens without a connection. */
  memory: Pick<globalThis.Storage, 'getItem' | 'setItem'>;
  open?: (userId: Id) => Promise<Database>;
  caches?: CacheStorage;
  locks?: LockManager;
  /** Starts the page again. */
  reload(): void;
}

/** Everything about the server that is not in a book. */
export interface Info {
  status: ServerStatus | undefined;
  lastSyncAt: string | null;
  pending: number;
}

export interface Link {
  state: ConnectionState;
  syncing: boolean;
  storage: 'device' | 'memory';
}

const SESSION_KEY = 'epigraph.session';
const LOCK = 'epigraph.sync';
/** Longer than two requests may take. After that the window with the lock was suspended. */
const LOCK_TIMEOUT_MS = 70_000;

export type Device = ReturnType<typeof createDevice>;

/** The copy of the server's data on this device: reading it, changing it and keeping it up to date. */
export const createDevice = (options: DeviceOptions) => {
  const { request, memory, locks } = options;
  const open = options.open ?? openDatabase;

  const session = createValue<Session | null | undefined>(undefined);
  const link = createValue<Link>({ state: 'online', syncing: false, storage: 'device' });
  const setLink = (change: Partial<Link>) => link.set({ ...link.get(), ...change });

  // ---------------------------------------------------------------- database

  const database = createValue<Database | undefined>(undefined);
  let opening: Promise<void> | null = null;
  let userId: Id | null = null;
  let repairedAt = Number.NEGATIVE_INFINITY;

  const openFor = (id: Id): Promise<void> => {
    userId = id;
    opening ??= open(id).then(
      (db) => database.set(db),
      () => goOnInMemory(id),
    );
    return opening;
  };

  const goOnInMemory = async (id: Id) => {
    database.set(await openInMemory(id));
    setLink({ storage: 'memory' });
  };

  const whenOpen = (): Promise<Database> => {
    const db = database.get();
    if (db) return Promise.resolve(db);
    return new Promise((resolve) => {
      const stop = database.subscribe(() => {
        const opened = database.get();
        if (!opened) return;
        stop();
        resolve(opened);
      });
    });
  };

  /**
   * Safari can lose the connection to its database in the background. Opening it again repairs that. When it
   * does not help, the page goes on in memory, and the stored data is there again after a reload.
   */
  const repair = async (broken: Database): Promise<void> => {
    if (database.get() !== broken || !userId) return;
    broken.close();
    const isRepeated = performance.now() - repairedAt < 10_000;
    repairedAt = performance.now();
    try {
      if (isRepeated) throw new Error('Repairing did not help');
      await broken.open();
      database.set(broken);
    } catch {
      await goOnInMemory(userId);
      void sync();
    }
  };

  const withDatabase = async <T>(work: (db: Database) => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      const db = await whenOpen();
      try {
        return await work(db);
      } catch (error) {
        if (!(error instanceof Dexie.DexieError) || attempt === 2) throw error;
        await repair(db);
      }
    }
  };

  // ---------------------------------------------------------------- reading

  /** Follows a query while somebody listens. */
  const live = <T>(query: (db: Database) => Promise<T>) => {
    const value = createValue<T | undefined>(undefined);
    let listening = 0;
    let stop: (() => void) | null = null;
    const start = () => {
      let subscription: { unsubscribe(): void } | undefined;
      const attach = () => {
        subscription?.unsubscribe();
        const db = database.get();
        subscription =
          db &&
          liveQuery(() => query(db)).subscribe({
            next: value.set,
            error: (error) => {
              console.error(error);
              void repair(db);
            },
          });
      };
      attach();
      const unfollow = database.subscribe(attach);
      return () => {
        unfollow();
        subscription?.unsubscribe();
      };
    };
    return {
      get: value.get,
      subscribe(listener: () => void) {
        listening += 1;
        stop ??= start();
        const unsubscribe = value.subscribe(listener);
        return () => {
          unsubscribe();
          listening -= 1;
        };
      },
      isUsed: () => listening > 0,
      stop() {
        stop?.();
        stop = null;
      },
    };
  };

  const info = live<Info>(async (db) => ({
    status: await readValue(db, 'status'),
    lastSyncAt: (await readValue(db, 'lastSyncAt')) ?? null,
    pending: (await unsentOps(db)).length,
  }));
  const library = live((db) => readView(db, LIBRARY));
  const books = new Map<Id, ReturnType<typeof live<View>>>();

  /** The rows of one book with its series, or only the library. */
  const view = (bookId: Id | null): Readable<View | undefined> => {
    if (!bookId) return library;
    const known = books.get(bookId);
    if (known) return known;
    const rows = live((db) => readView(db, bookId));
    const book = {
      ...rows,
      subscribe(listener: () => void) {
        // The last book stays in memory while a screen changes. It goes when another one opens.
        for (const [id, other] of books) {
          if (id !== bookId && !other.isUsed()) {
            other.stop();
            books.delete(id);
          }
        }
        books.set(bookId, book);
        const isFirst = !book.isUsed();
        const unsubscribe = rows.subscribe(listener);
        if (isFirst) void loadBook(bookId);
        return unsubscribe;
      },
    };
    books.set(bookId, book);
    return book;
  };

  const loadBook = async (bookId: Id) => {
    const scopes = await withDatabase(storedScopes);
    if (!scopes.has(bookId)) await sync();
  };

  // ---------------------------------------------------------------- sync

  let isSessionFresh = false;

  const openKnownUser = () => {
    const stored = memory.getItem(SESSION_KEY);
    if (!stored) return;
    try {
      const known = Session.parse(JSON.parse(stored));
      session.set(known);
      void openFor(known.user.id);
    } catch {
      // Written by another version. The next answer of the server replaces it.
    }
  };

  /** Changes must never be sent for somebody else, so this runs before them. */
  const checkSession = async () => {
    if (isSessionFresh) return;
    const current = await request(api.session);
    memory.setItem(SESSION_KEY, JSON.stringify(current));
    if (userId && userId !== current.user.id) {
      const db = await whenOpen();
      db.close();
      await options.caches?.delete(PICTURE_CACHE);
      options.reload();
      throw new ApiError('login_required');
    }
    isSessionFresh = true;
    session.set(current);
    await openFor(current.user.id);
  };

  const sendOps = async () => {
    for (;;) {
      const ops: Op[] = (await withDatabase(unsentOps)).slice(0, MAX_OPS_PER_REQUEST);
      if (ops.length === 0) return;
      const { rev, results } = await request(api.ops, { body: { ops } });
      const sent = new Set(ops.map((op) => op.opId));
      if (!results.some((result) => sent.has(result.opId))) throw new ApiError('internal');
      await withDatabase((db) => settleOps(db, rev, results));
    }
  };

  const pull = async (scope: Scope): Promise<Rev | null> => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const since = (await withDatabase(storedScopes)).get(scope) ?? 0;
      try {
        const response = await request(api.sync, { query: { book: scope || undefined, since } });
        if (await withDatabase((db) => storePull(db, scope, since, response))) {
          if (response.visible) await withDatabase((db) => sweepPictures(db, options.caches));
          return response.rev;
        }
      } catch (error) {
        if (scope === LIBRARY || !(error instanceof ApiError) || error.code !== 'not_found') throw error;
        await withDatabase((db) => dropScope(db, scope));
        return null;
      }
    }
    throw new ApiError('conflict');
  };

  const pullAll = async () => {
    const opened = [...books].filter(([, book]) => book.isUsed()).map(([id]) => id);
    const stored = (await withDatabase(storedScopes)).keys();
    let newest: Rev | null = null;
    for (const scope of new Set<Scope>([...opened, LIBRARY, ...stored])) {
      const scopes = await withDatabase(storedScopes);
      const isGone = scope !== LIBRARY && !opened.includes(scope) && !scopes.has(scope);
      if (isGone || (newest !== null && scopes.get(scope) === newest)) continue;
      newest = (await pull(scope)) ?? newest;
    }
    await withDatabase(forgetSettledOps);
    await withDatabase((db) => db.values.put({ key: 'lastSyncAt', value: now() }));
    if (opened.length > 0) askToKeepData();
  };

  const alone = async (work: () => Promise<void>): Promise<void> => {
    if (!locks) return work();
    try {
      await locks.request(LOCK, { signal: AbortSignal.timeout(LOCK_TIMEOUT_MS) }, work);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'TimeoutError') throw error;
      await locks.request(LOCK, { steal: true }, work);
    }
  };

  /** Sends what the reader changed, then loads what changed on the server. Never throws. */
  const sync = oneAtATime(async () => {
    setLink({ syncing: true });
    try {
      await checkSession();
      await alone(async () => {
        await sendOps();
        await pullAll();
      });
      setLink({ state: 'online', syncing: false });
    } catch (error) {
      if (!(error instanceof ApiError)) console.error(error);
      const isLogin = error instanceof ApiError && error.code === 'login_required';
      if (isLogin) isSessionFresh = false;
      if (session.get() === undefined) session.set(null);
      setLink({ state: isLogin ? 'login' : 'offline', syncing: false });
    }
  });

  const refreshStatus = oneAtATime(async () => {
    try {
      const status = await request(api.status);
      await withDatabase((db) => db.values.put({ key: 'status', value: status }));
    } catch {
      // The next sync brings the status too, and it reports a missing connection.
    }
  });

  let isAskedToKeep = false;
  const askToKeepData = () => {
    if (isAskedToKeep) return;
    isAskedToKeep = true;
    void globalThis.navigator?.storage?.persist?.();
  };

  /** A question may use a chapter that was ticked a moment ago. */
  const sendTicks = async () => {
    if ((await withDatabase(unsentOps)).length > 0) await sync();
  };

  let isStarted = false;

  return {
    session: session as Readable<Session | null | undefined>,
    link: link as Readable<Link>,
    info: info as Readable<Info | undefined>,
    view,
    request,
    sync,
    refreshStatus,

    /** Opens the data on the device and loads what is new. */
    start() {
      if (isStarted) return;
      isStarted = true;
      openKnownUser();
      void sync();
      void withDatabase((db) => sweepPictures(db, options.caches));
    },

    /** The page is looked at again, maybe after another login. */
    wake(): Promise<void> {
      isSessionFresh = false;
      return sync();
    },

    lostConnection() {
      setLink({ state: 'offline' });
    },

    /** The server said that it is at `rev`. Another window may have loaded it already. */
    async hear(rev: Rev): Promise<void> {
      const scopes = await withDatabase(storedScopes);
      const isOld = [...books].some(([id, book]) => book.isUsed() && !scopes.has(id));
      if (isOld || !scopes.has(LIBRARY) || Math.min(...scopes.values()) < rev) await sync();
    },

    async dispatch(input: OpInput): Promise<void> {
      const op = { opId: newId(), at: now(), ...input } as Op;
      const release = holdUpdates();
      try {
        await withDatabase((db) => addOp(db, op));
      } finally {
        release();
      }
      if (op.type === 'read.untick') await withDatabase((db) => sweepPictures(db, options.caches));
      await sync();
    },

    async ask(bookId: Id, text: string): Promise<Question> {
      await sendTicks();
      const question = await request(api.ask, { body: { id: newId(), bookId, text } });
      await withDatabase((db) => storeQuestion(db, question));
      return question;
    },

    async cancelQuestion(id: Id): Promise<void> {
      await request(api.cancelQuestion, { params: { id } });
      await sync();
    },

    async retryQuestion(id: Id): Promise<void> {
      await sendTicks();
      await request(api.retryQuestion, { params: { id } });
      await sync();
    },

    /** Stops every query and closes the database. */
    close() {
      for (const query of [info, library, ...books.values()]) query.stop();
      database.get()?.close();
    },
  };
};
