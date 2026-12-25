import { newId, type OpInput } from '@epigraph/shared';
import { allOrds, fixtureCardId, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import type { Device } from './device';
import { createBrowser, type Server, see } from './testing';

const { book } = fixtureIds;

let server: Server;
let ipad: ReturnType<typeof createBrowser>;
let laptop: ReturnType<typeof createBrowser>;
beforeEach(() => {
  server = createTestServices();
  storeTinyNovel(server.db, server.ownerId, allOrds(10));
  ipad = createBrowser(() => server);
  laptop = createBrowser(() => server);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  ipad.close();
  laptop.close();
  vi.restoreAllMocks();
});

const refusedOn = (device: Device) => {
  device.info.subscribe(() => undefined);
  return () => (device.info.get()?.refused ?? []).map(({ kind, text }) => [kind, text]);
};

it('keeps the text of everything that the server refuses until the reader has seen it', async () => {
  const [a, b] = [ipad.start(), laptop.start()];
  await see(a, (rows) => expect(rows.recap.size).toBe(11));
  const mysteryId = newId();
  const noteId = newId();
  const target = { bookId: book, targetType: 'mystery', targetId: mysteryId } as const;
  await b.dispatch({
    type: 'mystery.add',
    payload: { mysteryId, bookId: book, question: 'Who?', cardIds: [] },
  });
  await b.dispatch({ type: 'note.add', payload: { noteId, ...target, text: 'First' } });
  await a.sync();

  ipad.network = 'offline';
  const written: OpInput[] = [
    { type: 'note.add', payload: { noteId: newId(), ...target, text: 'A long note' } },
    { type: 'note.edit', payload: { noteId, text: 'A better note' } },
    { type: 'mystery.write_theory', payload: { mysteryId, theory: 'A long theory' } },
    {
      type: 'clue.add',
      payload: {
        clueId: newId(),
        mysteryId,
        chapterId: fixtureIds.chapter(1),
        text: 'A clue',
        quote: 'Words',
      },
    },
    { type: 'mystery.set_status', payload: { mysteryId, status: 'solved', answer: 'My answer' } },
    // Holds no text, so nobody has to hear of it.
    { type: 'seen.mark', payload: { targetType: 'mystery', targetIds: [mysteryId] } },
    { type: 'card.set_hero', payload: { cardId: fixtureCardId('Isolde Venn'), imageId: newId() } },
  ];
  for (const op of written) await a.dispatch(op);
  await b.dispatch({ type: 'mystery.delete', payload: { mysteryId } });
  await b.dispatch({ type: 'note.delete', payload: { noteId } });

  ipad.network = 'online';
  await a.sync();
  const expected = [
    ['note', 'A long note'],
    ['note', 'A better note'],
    ['theory', 'A long theory'],
    ['clue', 'A clue\n\n“Words”'],
    ['answer', 'My answer'],
  ];
  const refused = refusedOn(a);
  await vi.waitFor(() => expect(refused()).toEqual(expected));
  expect(a.info.get()?.pending).toBe(0);
  expect(a.link.get().state).toBe('online');
  await see(a, (rows) => expect(rows.mystery.has(mysteryId)).toBe(false));

  // Later syncs and a restart keep it and do not send it again.
  await a.sync();
  ipad.close();
  ipad.sent.length = 0;
  const again = ipad.start();
  await again.sync();
  expect(ipad.sent).not.toContain('POST /api/ops');
  const refusedAgain = refusedOn(again);
  await vi.waitFor(() => expect(refusedAgain()).toEqual(expected));
  for (const { id } of again.info.get()?.refused ?? []) await again.forgetRefused(id);
  await vi.waitFor(() => expect(refusedAgain()).toEqual([]));
  expect(await ipad.stored()).not.toContain('A long note');
});

it('keeps it also when the device has no space', async () => {
  const device = ipad.start();
  await see(device, (rows) => expect(rows.recap.size).toBe(11));
  const refused = refusedOn(device);
  ipad.isFull = true;
  await device.dispatch({ type: 'note.edit', payload: { noteId: newId(), text: 'Of a note that is gone' } });
  await vi.waitFor(() => expect(refused()).toEqual([['note', 'Of a note that is gone']]));
  ipad.isFull = false;
  await device.sync();
  expect(await ipad.stored()).toContain('Of a note that is gone');
});
