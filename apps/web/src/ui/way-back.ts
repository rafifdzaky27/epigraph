import type { Id } from '@epigraph/shared';
import { useLayoutEffect, useMemo } from 'react';
import { matchPath, useLocation, useNavigate, useNavigationType } from 'react-router';
import { patterns, type ScreenName } from '../routes';
import type { Leading } from './navigation';
import { type Tab, useRouteFrame } from './route-frame';

const NAMES: Partial<Record<ScreenName, string>> = {
  library: 'Library',
  bookHome: 'Home',
  reader: 'Reading',
  storySoFar: 'The story so far',
  chapters: 'Chapters',
  chapterRecap: 'Recap',
  ask: 'Ask',
  cards: 'Cards',
  cardDetail: 'Card',
  relationshipMap: 'Map',
  mysteries: 'Mysteries',
  mysteryDetail: 'Mystery',
  notes: 'Notes',
  settings: 'Settings',
};

/** They are the top of the app and of a book, and show its name instead of a way back. */
const TOPS: readonly (ScreenName | undefined)[] = ['library', 'bookHome'];

const screenAt = (address: string): ScreenName | undefined => {
  const pathname = address.split('?')[0] ?? '';
  return (Object.keys(patterns) as ScreenName[]).find((name) => matchPath(patterns[name], pathname));
};

const nameOf = (address: string | undefined): string => {
  const screen = address === undefined ? undefined : screenAt(address);
  return (screen && NAMES[screen]) ?? 'Back';
};

/** One entry of the history. */
interface Stop {
  address: string;
  /** Under this key the scroll memory has its place. */
  key: string;
  tab: Tab | 'none' | null;
  bookId: Id | null;
}

const TRAIL = 'epigraph:trail';

const storedTrail = (): (Stop | null)[] => {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(TRAIL) ?? '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

/** Screens by their place in the history. Stored, because the history outlives a reload. */
let trail: (Stop | null)[] | undefined;
const stops = () => {
  trail ??= storedTrail();
  return trail;
};

/** The router counts the entries of the app from 0. */
const placeInHistory = (): number => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** How the navigation opens a screen. */
interface Arrival {
  /** Opened from the navigation, so the reader did not come from the screen before. */
  byTab?: boolean;
  /** Go on where the screen with this key was left. */
  resume?: string | undefined;
}

/**
 * Where a tab was left, without what was closed with the way back since then. Tapping the tab goes on there, so a
 * look at another tab does not cost the place in a recap.
 */
export const lastPlace = (bookId: Id, tab: Tab): { address: string; state: Arrival } | null => {
  for (let place = placeInHistory(); place >= 0; place -= 1) {
    const stop = stops()[place];
    if (stop?.tab !== tab || stop.bookId !== bookId) continue;
    // A question in the address was meant for the field once, not for every visit.
    const address = tab === 'ask' ? (stop.address.split('?')[0] ?? stop.address) : stop.address;
    return { address, state: { byTab: true, resume: stop.key } };
  }
  return null;
};

/** The scroll place to start from, or null for the top: after a step back, or where a tab was left. */
export const useResumed = (): { from: string | undefined } | null => {
  const { state } = useLocation();
  const from = (state as Arrival | null)?.resume;
  return useNavigationType() === 'POP' || from ? { from } : null;
};

export interface WayBack {
  leading: Leading;
  /** Leads only to the list that belongs to this screen. Not needed where that list stands beside it. */
  toList: boolean;
}

/**
 * Goes back to the screen the reader came from. `parent` stands there after a direct link and after a tap on a tab,
 * because then no other screen led here.
 */
export const useWayBack = (parent: Leading | undefined): WayBack | undefined => {
  const location = useLocation();
  const navigate = useNavigate();
  const { tab, bookId } = useRouteFrame();
  const address = `${location.pathname}${location.search}`;
  const byTab = (location.state as Arrival | null)?.byTab ?? false;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the book of a screen without one may change later.
  useLayoutEffect(() => {
    stops()[placeInHistory()] = { address, key: location.key, tab, bookId };
    try {
      sessionStorage.setItem(TRAIL, JSON.stringify(stops()));
    } catch {
      // Without storage the trail lasts until the next reload.
    }
  }, [address, location.key]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the same address can stand at two places.
  const previous = useMemo(() => {
    const place = placeInHistory();
    let steps = 1;
    // A replaced screen can leave the same address twice in a row.
    while (steps <= place && stops()[place - steps]?.address === address) steps += 1;
    return steps <= place ? { steps, address: stops()[place - steps]?.address } : null;
  }, [address, location.key]);

  const ownWay = parent !== undefined && parent.to === undefined;
  if (ownWay || byTab || !previous || (!parent && TOPS.includes(screenAt(address))))
    return parent && { leading: parent, toList: true };
  return {
    leading: { label: nameOf(previous.address), onClick: () => void navigate(-previous.steps) },
    toList: parent !== undefined && previous.address?.split('?')[0] === parent.to?.split('?')[0],
  };
};
