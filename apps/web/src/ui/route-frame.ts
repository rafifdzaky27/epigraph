import type { Id } from '@epigraph/shared';
import { matchPath, useLocation } from 'react-router';
import { paths, patterns, type ScreenName } from '../routes';

export type Tab = 'home' | 'chapters' | 'ask' | 'cards' | 'mysteries';

interface Frame {
  /** `none` is a screen of the book that is not one of the five tabs. Null hides the navigation. */
  tab: Tab | 'none' | null;
  menu: boolean;
  /** Nothing of the app stands around the screen, not even its name. */
  isBare?: boolean;
}

const FRAMES: Record<ScreenName, Frame> = {
  library: { tab: null, menu: true },
  addBook: { tab: null, menu: false },
  bookHome: { tab: 'home', menu: true },
  reader: { tab: null, menu: false, isBare: true },
  storySoFar: { tab: 'home', menu: true },
  chapters: { tab: 'chapters', menu: true },
  chapterRecap: { tab: 'chapters', menu: true },
  ask: { tab: 'ask', menu: true },
  cards: { tab: 'cards', menu: true },
  cardDetail: { tab: 'cards', menu: true },
  imagePicker: { tab: null, menu: false },
  relationshipMap: { tab: 'cards', menu: true },
  mysteries: { tab: 'mysteries', menu: true },
  mysteryDetail: { tab: 'mysteries', menu: true },
  notes: { tab: 'none', menu: true },
  settings: { tab: 'none', menu: true },
};

const LAST_BOOK = 'epigraph:last-book';

/** Library and Settings have no book in their address. They keep the look of the last one. */
export const rememberBook = (bookId: Id): void => localStorage.setItem(LAST_BOOK, bookId);

/** For a book that is gone. */
export const forgetBook = (bookId: Id): void => {
  if (lastBook() === bookId) localStorage.removeItem(LAST_BOOK);
};

/** The book opened last on this device. */
export const lastBook = (): Id | null => localStorage.getItem(LAST_BOOK);

/**
 * Opens the app where the reader left it: the start address becomes the last book. Only for a fresh start, so that
 * Library can still be opened, loaded again and reached with the way back.
 */
export const startAtLastBook = (): void => {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  const bookId = lastBook();
  if (!bookId || location.pathname !== paths.library() || (entry && entry.type !== 'navigate')) return;
  history.replaceState(history.state, '', paths.bookHome(bookId));
};

export interface RouteFrame extends Frame {
  bookId: Id | null;
}

/** Which navigation belongs to the current address. */
export const useRouteFrame = (): RouteFrame => {
  const { pathname } = useLocation();
  for (const name of Object.keys(patterns) as ScreenName[]) {
    const match = matchPath(patterns[name], pathname);
    if (match) return { ...FRAMES[name], bookId: match.params.bookId ?? lastBook() };
  }
  return { tab: null, menu: true, bookId: lastBook() };
};
