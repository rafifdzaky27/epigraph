import type { Id } from '@epigraph/shared';
import { fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import type Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { expect, vi } from 'vitest';
import type { createTestServices } from '../../../../server/src/testing/index';
import { createRequest } from '../api';
import type { DeviceRows } from '../types';
import { createDevice, type Device } from './device';
import { type Database, openDatabase, type View } from './storage';

/** Cache Storage with only what the device uses. */
export const createCaches = () => {
  const stores = new Map<string, Map<string, Request>>();
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Request>();
    stores.set(name, store);
    return {
      put: async (url: string) => void store.set(url, new Request(url)),
      keys: async () => [...store.values()],
      delete: async (request: Request) => store.delete(request.url),
    };
  };
  const storage = {
    open,
    has: async (name: string) => stores.has(name),
    delete: async (name: string) => stores.delete(name),
  };
  return storage as typeof storage & CacheStorage;
};

export type Server = ReturnType<typeof createTestServices>;
type Network = 'online' | 'offline' | 'expired' | 'loses answers';

/** Lets every write except deleting fail like a browser without space, while `isFull` answers with true. */
const refuseWhenFull = (isFull: () => boolean) => (db: Dexie) => {
  db.use({
    stack: 'dbcore',
    create: (core) => ({
      ...core,
      table(name) {
        const table = core.table(name);
        return {
          ...table,
          async mutate(request) {
            if (!isFull() || request.type === 'delete' || request.type === 'deleteRange') {
              return table.mutate(request);
            }
            const failures = request.values.map(() => new DOMException('No space', 'QuotaExceededError'));
            return { numFailures: failures.length, failures: { ...failures }, lastResult: undefined };
          },
        };
      },
    }),
  });
};

/** What Safari does in the background: every request fails until the database is opened again. */
export const loseConnection = (db: Database): void => {
  const transaction = () => {
    throw new DOMException('Connection to Indexed Database server lost', 'UnknownError');
  };
  Object.assign(db, { core: { ...db.core, transaction } });
};

/** One browser: its storage lasts, and `start` opens the page again. */
export const createBrowser = (server: () => Server) => {
  const factory = new IDBFactory();
  const memory = new Map<string, string>();
  const caches = createCaches();
  const pages: Device[] = [];
  const browser = {
    network: 'online' as Network,
    sent: [] as string[],
    caches,
    memory,
    reload: vi.fn(),
    databases: [] as Database[],
    isFull: false,
    /** Stands for the service worker, which loads and stores a picture. */
    loadPicture: undefined as ((address: string) => Promise<boolean>) | undefined,
    /** Answers instead of the server when it gives a response. */
    intercept: (_url: string, _init: RequestInit): Response | undefined => undefined,
    async open(id: Id): Promise<Database> {
      const db = await openDatabase(id, {
        indexedDB: factory,
        IDBKeyRange,
        addons: [refuseWhenFull(() => browser.isFull)],
      });
      browser.databases.push(db);
      return db;
    },
    /** The text of everything in the database, as somebody would find it on the device. */
    async stored(): Promise<string> {
      const db = await browser.open(userOf(server()));
      const tables = await Promise.all(db.tables.map((table) => table.toArray()));
      db.close();
      return JSON.stringify(tables);
    },
    start(): Device {
      const device = createDevice({
        request: createRequest(async (url, init) => {
          if (browser.network === 'offline') throw new TypeError('Failed to fetch');
          if (browser.network === 'expired') return new Response(null, { status: 401 });
          browser.sent.push(`${init.method} ${url.split('?')[0]}`);
          const other = browser.intercept(url, init);
          if (other) return other;
          // The signal of jsdom and the requests of Node do not fit together.
          const response = await server().app.request(url, { ...init, signal: undefined });
          if (browser.network === 'loses answers') throw new TypeError('Failed to fetch');
          return response;
        }),
        memory: {
          getItem: (key) => memory.get(key) ?? null,
          setItem: (key, value) => void memory.set(key, value),
        },
        caches,
        open: browser.open,
        reload: browser.reload,
        loadPicture: browser.loadPicture,
      });
      pages.push(device);
      device.start();
      return device;
    },
    close() {
      for (const page of pages.splice(0)) page.close();
    },
  };
  return browser;
};

const userOf = ({ ownerId }: Server) => ownerId;

/** Waits until a book on the device looks as expected. */
export const see = async (
  device: Device,
  check: (rows: DeviceRows) => void,
  bookId: Id | null = fixtureIds.book,
) => {
  const value = device.view(bookId);
  const stop = value.subscribe(() => undefined);
  await vi.waitFor(() => {
    const view = value.get() as View;
    expect(view?.ready).toBe(true);
    check(view.rows);
  });
  return { rows: () => (value.get() as View).rows, stop };
};
