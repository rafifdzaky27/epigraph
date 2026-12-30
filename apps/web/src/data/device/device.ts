import {
  ApiError,
  api,
  type BookText,
  bookPictureUrls,
  Id,
  MAX_OPS_PER_REQUEST,
  newId,
  now,
  type Op,
  type OpInput,
  type OpResult,
  type Question,
  type Rev,
  type ServerStatus,
  Session,
  SYNC_SHAPE,
  TEXT_VERSION,
} from '@epigraph/shared';
import { liveQuery } from 'dexie';
import { holdUpdates } from '../../pwa/busy';
import { BOOK_PICTURE_CACHE, PICTURE_CACHE } from '../../pwa/picture-cache';
import type { Request } from '../api';
import type { ConnectionState, RefusedText } from '../types';
import { preloadPictures } from './preload';
import { textOf } from './refused';
import {
  addOps,
  copyView,
  type Database,
  dropScope,
  forgetRefused,
  forgetSettledOps,
  hideUnstored,
  isConnectionLost,
  isDiskFull,
  LIBRARY,
  openAgain,
  openDatabase,
  openInMemory,
  readOutbox,
  readText,
  readValue,
  readView,
  type Scope,
  settleHeld,
  settleOps,
  shownPictures,
  storedScopes,
  storePull,
  storeQuestion,
  storeText,
  sweepBookPictures,
  sweepPictures,
  unsentOps,
  type View,
  type WaitingOp,
  wantedPictures,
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
  /** Loads a picture so that it is stored. Leave it out where nothing stores pictures. */
  loadPicture?: ((address: string) => Promise<boolean>) | undefined;
  /** Starts the page again. */
  reload(): void;
}

/** Everything about the server that is not in a book. */
export interface Info {
  status: ServerStatus | undefined;
  lastSyncAt: string | null;
  pending: number;
  refused: RefusedText[];
}

export interface Link {
  state: ConnectionState;
  syncing: boolean;
  /** `memory` also when the database is fine but cannot take anything new. */
  storage: 'device' | 'memory';
}

const SESSION_KEY = 'epigraph.session';
const LOCK = 'epigraph.sync';
/** Longer than two requests may take. After that the window with the lock was suspended. */
const LOCK_TIMEOUT_MS = 70_000;
/** How often something is tried on a database that loses its connection. */
const ATTEMPTS = 3;
/** So many connections in a row without one successful read mean that the stored data cannot be read. */
const READ_ATTEMPTS = 10;
const PAUSES_MS = [0, 100, 1000];
/** Enough to find one bad operation in the largest batch, and few enough for a server that is broken. */
const MAX_FAILED_SENDS = 12;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Of these only the last one counts, so a later one must not arrive before an earlier one. */
const REPLACING: readonly Op['type'][] = ['settings.update', 'book.set_hero', 'card.set_hero', 'place.save'];

/** What later operations need from this one: the row that it makes, or its place in the order. */
const neededFrom = (op: Op): string | null => {
  switch (op.type) {
    case 'note.add':
      return op.payload.noteId;
    case 'mystery.add':
    case 'question.save_as_mystery':
      return op.payload.mysteryId;
    case 'clue.add':
      return op.payload.clueId;
    case 'bookmark.add':
      return op.payload.bookmarkId;
    default:
      return REPLACING.includes(op.type) ? op.type : null;
  }
};

/** Leaves out the failed operations and the later ones that need them. */
const independentOf = (failed: ReadonlySet<Id>, ops: Op[]): Op[] => {
  const missing = new Set<unknown>();
  return ops.filter((op) => {
    const needs = [op.type, ...Object.values(op.payload).flat()];
    if (!failed.has(op.opId) && !needs.some((need) => missing.has(need))) return true;
    const needed = neededFrom(op);
    if (needed) missing.add(needed);
    return false;
  });
};

/** What the reader is told after a failed sync. */
const stateAfter = (error: unknown): ConnectionState => {
  if (!(error instanceof ApiError)) return 'fault';
  if (error.code === 'login_required') return 'login';
  if (error.code === 'offline') return 'offline';
  return error.code === 'server_down' ? 'down' : 'fault';
};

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
  /** Counts the connections, so that a late failure of an old one does not close the new one. */
  let connection = 0;
  let opening: Promise<void> | null = null;
  let repairing: Promise<void> | null = null;
  let userId: Id | null = null;
  let isClosed = false;
  let isInMemory = false;
  let isFull = false;

  /** Changes that could not be stored. They show and are sent like the others, but end with the page. */
  const held = createValue<WaitingOp[]>([]);
  const showStorage = () => {
    const storage = isInMemory || isFull || held.get().length > 0 ? 'memory' : 'device';
    if (link.get().storage !== storage) setLink({ storage });
  };

  const use = (db: Database) => {
    connection += 1;
    database.set(db);
  };

  const openFor = (id: Id): Promise<void> => {
    userId = id;
    opening ??= open(id)
      .catch(async (error) => {
        if (isDiskFull(error) && (await freeSpace())) return open(id);
        throw error;
      })
      .then(use, (error) => {
        console.error(error);
        return goOnInMemory(id);
      });
    return opening;
  };

  /** The last resort. The stored data is there again after a reload. */
  const goOnInMemory = async (id: Id) => {
    if (isInMemory || isClosed) return;
    isInMemory = true;
    const db = await openInMemory(id);
    for (const [scope, query] of [[LIBRARY, library] as const, ...books]) {
      const shown = query.get();
      if (shown?.ready) await copyView(db, scope, shown.rows);
    }
    use(db);
    showStorage();
  };

  const whenOpen = async (): Promise<Database> => {
    await repairing;
    const db = database.get();
    if (db) return db;
    return new Promise((resolve) => {
      const stop = database.subscribe(() => {
        const opened = database.get();
        if (!opened) return;
        stop();
        resolve(opened);
      });
    });
  };

  /** Safari can lose the connection to its database in the background. Opening it again repairs that. */
  const repair = (failed: number): Promise<void> => {
    if (failed === connection) {
      repairing ??= reopen().finally(() => {
        repairing = null;
      });
    }
    return repairing ?? Promise.resolve();
  };

  const reopen = async () => {
    const db = database.get();
    for (const ms of PAUSES_MS) {
      await pause(ms);
      if (!db || isClosed) return;
      try {
        await openAgain(db);
        use(db);
        return;
      } catch (error) {
        console.error(error);
      }
    }
    if (userId) await goOnInMemory(userId);
    void sync();
  };

  let freedAt = Number.NEGATIVE_INFINITY;
  /** The stored pictures can be loaded again, and what the reader wrote cannot. */
  const freeSpace = async (): Promise<boolean> => {
    if (!options.caches || performance.now() - freedAt < 60_000) return false;
    freedAt = performance.now();
    const { caches } = options;
    const freed = [PICTURE_CACHE, BOOK_PICTURE_CACHE].map((name) => caches.delete(name).catch(() => false));
    return (await Promise.all(freed)).includes(true);
  };

  const withDatabase = async <T>(work: (db: Database) => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      const db = await whenOpen();
      const used = connection;
      try {
        return await work(db);
      } catch (error) {
        if (attempt === ATTEMPTS) throw error;
        if (isDiskFull(error)) {
          if (!(await freeSpace())) throw error;
        } else if (isConnectionLost(error)) await repair(used);
        else throw error;
      }
    }
  };

  let lastChange: Promise<void> = Promise.resolve();
  /** Changes of the outbox run one after another, so that the operations keep their order. */
  const inOrder = (work: () => Promise<void>): Promise<void> => {
    const done = lastChange.then(work);
    lastChange = done.catch(() => undefined);
    return done;
  };

  let release: (() => void) | null = null;
  /** The page must not end without a question while something that was not sent is only in memory. */
  const holdWhileUnsent = (isUnsent: boolean) => {
    if (isUnsent) release ??= holdUpdates(true);
    else {
      release?.();
      release = null;
    }
  };

  /** Stores an operation, and the ones that did not fit before. Never fails: the last place is the memory. */
  const store = (op?: Op): Promise<void> =>
    inOrder(async () => {
      const ops: WaitingOp[] = op ? [...held.get(), { op, ackRev: null }] : held.get();
      if (ops.length === 0) return;
      try {
        await withDatabase((db) => addOps(db, ops));
        if (held.get().length > 0) held.set([]);
        holdWhileUnsent(isInMemory);
      } catch (error) {
        console.error(error);
        if (op) held.set(ops);
        holdWhileUnsent(true);
        if (op?.type === 'read.untick') await withDatabase((db) => hideUnstored(db, op)).catch(console.error);
      }
      showStorage();
    });

  // ---------------------------------------------------------------- reading

  /** Follows a query while somebody listens. */
  const live = <T>(query: (db: Database, held: WaitingOp[]) => Promise<T>) => {
    const value = createValue<T | undefined>(undefined);
    let listening = 0;
    let stop: (() => void) | null = null;
    const start = () => {
      let subscription: { unsubscribe(): void } | undefined;
      let failures = 0;
      const attach = () => {
        subscription?.unsubscribe();
        const db = database.get();
        const used = connection;
        const waiting = held.get();
        subscription =
          db &&
          liveQuery(() => query(db, waiting)).subscribe({
            next(result) {
              failures = 0;
              value.set(result);
            },
            error(error) {
              console.error(error);
              failures += 1;
              if (failures < READ_ATTEMPTS && isConnectionLost(error)) void repair(used);
              else if (userId) void goOnInMemory(userId);
            },
          });
      };
      attach();
      const unfollow = [database.subscribe(attach), held.subscribe(attach)];
      return () => {
        for (const stop of unfollow) stop();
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

  const info = live<Info>(async (db, waiting) => ({
    status: await readValue(db, 'status'),
    lastSyncAt: (await readValue(db, 'lastSyncAt')) ?? null,
    pending: (await unsentOps(db, waiting)).length,
    refused: (await readOutbox(db, waiting)).flatMap(({ op, refused }) => {
      const written = refused && textOf(op);
      return written ? { id: op.opId, ...written, writtenAt: op.at } : [];
    }),
  }));
  const library = live((db, waiting) => readView(db, LIBRARY, waiting));
  const books = new Map<Id, ReturnType<typeof live<View>>>();

  /** The rows of one book with its series, or only the library. */
  const view = (bookId: Id | null): Readable<View | undefined> => {
    if (!bookId) return library;
    const known = books.get(bookId);
    if (known) return known;
    const rows = live((db, waiting) => readView(db, bookId, waiting));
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
        if (isFirst) loadBook(bookId).catch(console.error);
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
  /** The last sync has left something undone that a later one can do. */
  let isBehind = false;

  /** Another window of this browser stores its session too, after a login of somebody else. */
  const isUserReplaced = (): boolean => {
    try {
      const stored = memory.getItem(SESSION_KEY);
      return userId !== null && stored !== null && Session.parse(JSON.parse(stored)).user.id !== userId;
    } catch {
      return false;
    }
  };

  const openKnownUser = () => {
    try {
      const stored = memory.getItem(SESSION_KEY);
      if (!stored) return;
      const known = Session.parse(JSON.parse(stored));
      session.set(known);
      void openFor(known.user.id);
    } catch {
      // Not readable, or written by another version. The next answer of the server replaces it.
    }
  };

  /** Changes must never be sent for somebody else, so this runs before them. */
  const checkSession = async () => {
    if (isSessionFresh && !isUserReplaced()) return;
    const current = await request(api.session);
    try {
      memory.setItem(SESSION_KEY, JSON.stringify(current));
    } catch (error) {
      // Then the app does not open without a connection, and everything else works.
      console.error(error);
    }
    if (userId && userId !== current.user.id) {
      const db = await whenOpen();
      isClosed = true;
      db.close();
      await options.caches?.delete(PICTURE_CACHE);
      await options.caches?.delete(BOOK_PICTURE_CACHE);
      options.reload();
      throw new ApiError('login_required');
    }
    isSessionFresh = true;
    session.set(current);
    await openFor(current.user.id);
  };

  const readUnsent = (): Promise<Op[]> => withDatabase((db) => unsentOps(db, held.get()));

  const settle = (rev: Rev, results: OpResult[]): Promise<void> =>
    inOrder(async () => {
      if (held.get().length > 0) held.set(settleHeld(held.get(), rev, results));
      await withDatabase((db) => settleOps(db, rev, results));
    });

  /** Sends a batch. False when the server has answered and could not process it. */
  const send = async (ops: Op[]): Promise<boolean> => {
    try {
      const { rev, results } = await request(api.ops, { body: { ops } });
      const sent = new Set(ops.map((op) => op.opId));
      if (!results.some((result) => sent.has(result.opId))) return false;
      await settle(rev, results);
      return true;
    } catch (error) {
      const isAnswer =
        error instanceof ApiError && !['offline', 'server_down', 'login_required'].includes(error.code);
      if (!isAnswer) throw error;
      console.error(error);
      return false;
    }
  };

  /**
   * Sends everything that waits. An operation that the server fails at stays for the next sync, with the ones
   * that build on it, and does not hold up the others. Smaller and smaller batches find it. True when nothing
   * stays.
   */
  const sendOps = async (): Promise<boolean> => {
    const failed = new Set<Id>();
    let size = MAX_OPS_PER_REQUEST;
    for (let failures = 0; failures < MAX_FAILED_SENDS; ) {
      const ops = independentOf(failed, await readUnsent()).slice(0, size);
      const [first] = ops;
      if (!first) break;
      if (await send(ops)) continue;
      failures += 1;
      if (ops.length === 1) failed.add(first.opId);
      size = ops.length === 1 ? MAX_OPS_PER_REQUEST : Math.ceil(ops.length / 2);
    }
    const atRisk = isInMemory ? await withDatabase((db) => readOutbox(db, held.get())) : held.get();
    holdWhileUnsent(atRisk.some(({ ackRev }) => ackRev === null));
    return (await readUnsent()).length === 0;
  };

  const sweep = async (): Promise<void> => {
    if (!options.caches) return;
    try {
      const shown = await withDatabase(shownPictures);
      if (shown) await sweepPictures(options.caches, shown);
      const { caches } = options;
      await withDatabase((db) => sweepBookPictures(db, caches));
    } catch (error) {
      console.error(error);
    }
  };

  const loadingTexts = new Map<Id, Promise<BookText>>();
  /** Books whose text and pictures are all on the device. */
  const completeTexts = new Set<Id>();

  const loadText = async (bookId: Id): Promise<BookText> => {
    const stored = await withDatabase((db) => readText(db, bookId));
    if (stored?.version === TEXT_VERSION) return stored;
    try {
      const text = await request(api.bookText, { params: { id: bookId } });
      // Without space it is loaded again the next time.
      await withDatabase((db) => storeText(db, text)).catch(console.error);
      return text;
    } catch (error) {
      if (stored) return stored;
      throw error;
    }
  };

  /** The text of a book from this device, or from the server the first time. */
  const bookText = (bookId: Id): Promise<BookText> => {
    const known = loadingTexts.get(bookId);
    if (known) return known;
    const loading = loadText(bookId).finally(() => loadingTexts.delete(bookId));
    loadingTexts.set(bookId, loading);
    return loading;
  };

  /** After the disk was full the pictures only come back when somebody looks at them. */
  const preload = oneAtATime(async () => {
    const { caches, loadPicture: load } = options;
    if (!caches || !load || isInMemory || freedAt > 0) return;
    const mayGoOn = () => !isClosed && !globalThis.document?.hidden && link.get().state === 'online';
    const estimate = globalThis.navigator?.storage?.estimate && (() => navigator.storage.estimate());
    try {
      const pictures = { caches, load, mayGoOn, estimate };
      await preloadPictures(await withDatabase(wantedPictures), pictures);
      for (const [bookId, book] of books) {
        if (!book.isUsed() || completeTexts.has(bookId) || !mayGoOn()) continue;
        if (await preloadPictures(bookPictureUrls(await bookText(bookId)), pictures)) {
          completeTexts.add(bookId);
        }
      }
    } catch (error) {
      console.error(error);
    }
  });

  const pull = async (scope: Scope): Promise<Rev | null> => {
    // An address with a typing error. The server refuses such an id, and that is no lost connection.
    if (scope !== LIBRARY && !Id.safeParse(scope).success) return null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const since = (await withDatabase(storedScopes)).get(scope) ?? 0;
      try {
        const response = await request(api.sync, {
          query: { book: scope || undefined, since, shape: SYNC_SHAPE },
        });
        if (await withDatabase((db) => storePull(db, scope, since, response))) {
          if (response.visible) await sweep();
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
      await store();
      await alone(async () => {
        // Somebody else may have signed in while another window had the lock.
        await checkSession();
        isBehind = !(await sendOps());
        await pullAll();
      });
      isFull = false;
      setLink({ state: 'online', syncing: false });
      void preload();
    } catch (error) {
      if (!(error instanceof ApiError)) console.error(error);
      isFull = isDiskFull(error);
      // On a full disk every try would load the same again.
      isBehind = !isFull;
      const state = stateAfter(error);
      if (state === 'login') isSessionFresh = false;
      if (session.get() === undefined) session.set(null);
      // The server has answered when only storing its answer failed.
      setLink({ state: isFull ? 'online' : state, syncing: false });
    }
    showStorage();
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
    if ((await readUnsent()).length > 0) await sync();
  };

  let isStarted = false;

  return {
    session: session as Readable<Session | null | undefined>,
    link: link as Readable<Link>,
    info: info as Readable<Info | undefined>,
    view,
    request,
    sync,
    bookText,
    isBehind: () => isBehind,
    refreshStatus,

    /** Opens the data on the device and loads what is new. */
    start() {
      if (isStarted) return;
      isStarted = true;
      openKnownUser();
      void sync();
      void sweep();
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
      const releaseUpdates = holdUpdates();
      await store(op);
      releaseUpdates();
      if (op.type === 'read.untick') await sweep();
      await sync();
    },

    /** The reader does not need the text of a refused operation any more. */
    forgetRefused: (opId: Id): Promise<void> =>
      inOrder(async () => {
        if (held.get().length > 0) held.set(held.get().filter(({ op }) => op.opId !== opId));
        await withDatabase((db) => forgetRefused(db, opId));
      }),

    async ask(bookId: Id, text: string): Promise<Question> {
      await sendTicks();
      const question = await request(api.ask, { body: { id: newId(), bookId, text } });
      // The server has it, so the question must not look like one that was not sent.
      await withDatabase((db) => storeQuestion(db, question)).catch(console.error);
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
      isClosed = true;
      holdWhileUnsent(false);
      for (const query of [info, library, ...books.values()]) query.stop();
      database.get()?.close();
    },
  };
};
