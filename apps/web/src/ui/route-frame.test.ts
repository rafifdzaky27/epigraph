import { newId } from '@epigraph/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { paths } from '../routes';
import { rememberBook, startAtLastBook } from './route-frame';

const bookId = newId();
const startAt = (address: string, type: NavigationTimingType = 'navigate') => {
  history.replaceState(null, '', address);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as PerformanceNavigationTiming]);
  startAtLastBook();
  return location.pathname;
};
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

it('opens the last book, and the library while there is none', () => {
  expect(startAt('/')).toBe('/');
  rememberBook(bookId);
  expect(startAt('/')).toBe(paths.bookHome(bookId));
});

it('leaves a loaded again library and every other address alone', () => {
  rememberBook(bookId);
  expect(startAt('/', 'reload')).toBe('/');
  expect(startAt('/', 'back_forward')).toBe('/');
  expect(startAt(paths.cards(bookId))).toBe(paths.cards(bookId));
});
