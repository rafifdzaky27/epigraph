import type { Session } from '@epigraph/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSession } from '../data';
import { useDraft } from './draft';

vi.mock('../data', async (original) => {
  const data = await original<typeof import('../data')>();
  return { ...data, useSession: vi.fn(data.useSession) };
});

const open = (target: string, ticked?: string[]) =>
  renderHook((ids: string[] | undefined) => useDraft<string>(target, new Set(ids)), {
    initialProps: ticked,
  });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('gives a text back after the editor was closed, until it is cleared', () => {
  const first = open('note.1');
  act(() => first.result.current.save('Half a thought'));
  first.unmount();
  const second = open('note.1');
  expect(second.result.current.value).toBe('Half a thought');
  expect(open('note.2').result.current.value).toBeNull();
  act(() => second.result.current.clear());
  expect(open('note.1').result.current.value).toBeNull();
  expect(localStorage).toHaveLength(0);
});

it('keeps the text of one reader away from another one', () => {
  const mine = open('note.1');
  act(() => mine.result.current.save('Only mine'));
  mine.unmount();
  const session = vi.mocked(useSession).getMockImplementation()?.() as Session;
  const other = { ...session, user: { ...session.user, id: 'somebody-else' } };
  vi.mocked(useSession).mockReturnValue(other);
  expect(open('note.1').result.current.value).toBeNull();
});

it('hides a text while one of its chapters is not ticked, and does not lose it to a new one', () => {
  const { result, rerender } = open('card.1', ['one', 'two']);
  act(() => result.current.save('From chapter two', ['one', 'two']));
  rerender(['one']);
  expect(result.current.value).toBeNull();
  act(() => result.current.save('From chapter one', ['one']));
  expect(result.current.value).toBe('From chapter one');
  act(() => result.current.clear());
  expect(result.current.value).toBeNull();
  rerender(['one', 'two']);
  expect(result.current.value).toBe('From chapter two');
});

it('goes on without a place to store, for as long as the page is open', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  const first = open('note.1');
  act(() => first.result.current.save('Not stored'));
  first.unmount();
  const second = open('note.1');
  expect(second.result.current.value).toBe('Not stored');
  act(() => second.result.current.clear());
});
