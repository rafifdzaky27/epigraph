import { newId, ServerStatus, SyncResponse } from '@epigraph/shared';
import { allOrds, chapters, fixtureIds, tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it, vi } from 'vitest';
import { currentRev } from '../db/index';
import { storeTinyNovel } from '../db/visible-fixture';
import { createTestServices } from '../testing/index';

const status = tinyNovelStatus();
vi.mock('../pictures/index', async (original) => ({
  ...(await original<typeof import('../pictures/index')>()),
  pictureQuota: () => status.pictures,
}));
vi.mock('../kosync/index', async (original) => ({
  ...(await original<typeof import('../kosync/index')>()),
  kosyncStatus: () => status.kosync,
}));

const start = () => {
  const test = createTestServices();
  storeTinyNovel(test.db, test.ownerId, allOrds(3));
  const sync = async (query: string) => {
    const response = await test.app.request(`/api/sync?${query}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    return SyncResponse.parse(await response.json());
  };
  return { ...test, sync, rev: currentRev(test.db, test.ownerId) };
};
const book = `book=${fixtureIds.book}`;

describe('GET /api/sync', () => {
  it('sends a book without a trace of unread chapters', async () => {
    const { sync, rev } = start();
    const response = await sync(book);
    expect(response).toMatchObject({ bookId: fixtureIds.book, rev });
    expect(response.visible?.recap).toHaveLength(4);
    const text = JSON.stringify(response);
    for (const { ord, marker, title } of chapters.slice(4)) {
      expect(text, `chapter ${ord}`).not.toContain(marker);
      if (title) expect(text, `chapter ${ord}`).not.toContain(title);
    }
  });

  it('sends only the library without a book', async () => {
    const { visible, bookId } = await start().sync('');
    expect(bookId).toBeNull();
    expect(Object.keys(visible ?? {})).toEqual(['settings', 'series', 'book']);
  });

  it('sends nothing twice, and everything to a device that is ahead of a restored backup', async () => {
    const { sync, rev } = start();
    expect(await sync(`${book}&since=${rev}`)).toMatchObject({ rev, upserts: [], visible: null });
    const everything = await sync(book);
    expect(await sync(`${book}&since=${rev + 50}`)).toMatchObject({
      rev,
      upserts: everything.upserts,
      visible: everything.visible,
    });
  });

  it('answers not_found for an unknown book', async () => {
    const { app } = start();
    expect((await app.request(`/api/sync?book=${newId()}`)).status).toBe(404);
  });
});

it('GET /api/status collects the parts of the other modules', async () => {
  const response = await start().app.request('/api/status');
  expect(response.status).toBe(200);
  expect(ServerStatus.parse(await response.json())).toMatchObject({
    pictures: status.pictures,
    kosync: status.kosync,
    ai: { state: 'ok' },
    jobs: [],
  });
});
