import { newId, now, type OpInput, ServerStatus, SyncResponse } from '@epigraph/shared';
import { allOrds, chapters, fixtureIds, tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it, vi } from 'vitest';
import { currentRev } from '../db/index';
import { storeTinyNovel } from '../db/visible-fixture';
import { applyOps } from '../ops/index';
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

  it('leaves types out that an app from before the reader does not know', async () => {
    const { sync, services, ownerId } = start();
    const op = (input: OpInput) => ({ opId: newId(), at: now(), ...input });
    const { results } = applyOps(services, ownerId, [
      op({
        type: 'place.save',
        payload: {
          bookId: fixtureIds.book,
          chapterId: fixtureIds.chapter(4),
          offset: 7,
          share: 0.2,
          deviceId: newId(),
          deviceName: 'iPad',
        },
      }),
      op({
        type: 'bookmark.add',
        payload: {
          bookmarkId: newId(),
          bookId: fixtureIds.book,
          chapterId: fixtureIds.chapter(4),
          offset: 7,
          text: 'A line',
        },
      }),
    ]);
    expect(results.map(({ status }) => status)).toEqual(['applied', 'applied']);
    const types = async (query: string) => {
      const { upserts, visible } = await sync(query);
      const known = (type: string) => ['place', 'bookmark'].includes(type);
      return [upserts.map(({ type }) => type).filter(known), Object.keys(visible ?? {}).filter(known)];
    };
    expect(await types(book)).toEqual([[], []]);
    expect(await types(`${book}&shape=2`)).toEqual([
      ['place', 'bookmark'],
      ['place', 'bookmark'],
    ]);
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

  it('sends the rest when one row breaks a rule, and logs it without its text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { sync, db } = start();
    const everything = await sync(book);
    const recap = everything.upserts.find((row) => row.type === 'recap' && row.data.body);
    if (recap?.type !== 'recap' || !recap.data.body) throw new Error('No recap');
    const block = {
      type: 'picture',
      id: newId(),
      imageId: newId(),
      caption: 'word '.repeat(50),
      cardId: null,
    };
    db.prepare('UPDATE recaps SET body = ? WHERE id = ?').run(
      JSON.stringify({ ...recap.data.body, blocks: [block] }),
      recap.id,
    );
    const { upserts } = await sync(book);
    expect(upserts).toEqual(everything.upserts.filter(({ id }) => id !== recap.id));
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toBe(
      `Sync left out recap ${recap.id}: too_big at data.body.blocks.0.caption`,
    );
    log.mockRestore();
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
