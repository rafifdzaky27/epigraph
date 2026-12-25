import { newId } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
} from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { deviceHooks as data } from './hooks';
import { device } from './instance';

const { book } = fixtureIds;
const server = createTestServices();
let isOnline = true;

beforeAll(() => {
  storeTinyNovel(server.db, server.ownerId, allOrds(10));
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!isOnline) throw new TypeError('Failed to fetch');
    // The signal of jsdom and the requests of Node do not fit together.
    return server.app.request(url, { ...init, signal: undefined });
  });
});
afterAll(() => {
  device.close();
  vi.unstubAllGlobals();
});

/** Reads one of everything, as the screens of a book do together. */
const useScreen = () => ({
  session: data.useSession(),
  library: data.useLibrary(),
  book: data.useBook(book),
  chapters: data.useChapters(book),
  recap: data.useRecap(fixtureIds.chapter(10)),
  previously: data.usePreviously(book),
  cards: data.useCards(book),
  card: data.useCard(fixtureCardId('Isolde Venn')),
  mystery: data.useMystery(fixtureMysteryId(LAMP_MYSTERY)),
  noMystery: data.useMystery(newId()),
  notes: data.useNotes(book),
  ask: data.useAsk(book),
  images: data.useBookImages(book),
  settings: data.useSettings(),
  status: data.useStatus(),
  jobs: data.useJobs(),
  connection: data.useConnection(),
  ops: data.useOps(),
});

let now = {} as ReturnType<typeof useScreen>;
const Screen = () => {
  now = useScreen();
  return null;
};

it('answers every hook from the device, and changes show without a connection', async () => {
  render(
    <MemoryRouter initialEntries={[`/books/${book}`]}>
      <Routes>
        <Route path="/books/:bookId" element={<Screen />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(now.chapters).toBeUndefined();
  await waitFor(() => {
    const waiting = Object.entries(now).filter(([, value]) => value === undefined);
    expect(waiting.map(([name]) => name)).toEqual([]);
    expect(now.connection.lastSyncAt).not.toBeNull();
  });
  expect(now.session?.user.name).toBe('Reader');
  expect(now.chapters?.filter((chapter) => chapter.read)).toHaveLength(11);
  expect(now.recap?.recap).toBeTruthy();
  expect(now.card?.card.name).toBe('Isolde Venn');
  expect(now.noMystery).toBeNull();
  expect(now.connection).toMatchObject({ state: 'online', storage: 'device' });

  isOnline = false;
  act(() => {
    now.ops.dispatch({
      type: 'read.untick',
      payload: { bookId: book, chapterIds: [fixtureIds.chapter(10)] },
    });
    now.ops.dispatch({
      type: 'note.add',
      payload: { noteId: newId(), bookId: book, targetType: 'book', targetId: book, text: 'Offline' },
    });
  });
  await waitFor(() => {
    expect(now.recap?.recap).toBeNull();
    expect(now.book?.chaptersRead).toBe(10);
    expect(now.notes?.map(({ note }) => note.text)).toEqual(['Offline']);
    expect(now.ops.pending).toBe(2);
    expect(now.connection.state).toBe('offline');
  });

  isOnline = true;
  act(() => now.connection.retry());
  await waitFor(() => {
    expect(now.ops.pending).toBe(0);
    expect(now.connection.state).toBe('online');
  });
  expect(server.db.prepare('SELECT text FROM notes').pluck().all()).toEqual(['Offline']);
});
