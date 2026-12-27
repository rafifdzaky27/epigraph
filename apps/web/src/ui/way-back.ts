import { useLayoutEffect, useMemo } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import { patterns, type ScreenName } from '../routes';
import type { Leading } from './navigation';

const NAMES: Partial<Record<ScreenName, string>> = {
  library: 'Library',
  bookHome: 'Home',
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

const nameOf = (address: string | undefined): string => {
  const pathname = address?.split('?')[0] ?? '';
  const screen = (Object.keys(patterns) as ScreenName[]).find((name) => matchPath(patterns[name], pathname));
  return (screen && NAMES[screen]) ?? 'Back';
};

/** Addresses by their place in the history. Empty after a reload, although the history is still there. */
const visited = new Map<number, string>();

/** The router counts the entries of the app from 0. */
const placeInHistory = (): number => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** Goes back to the screen the reader came from. Without one, for example after a direct link, `fixed` stays. */
export const useWayBack = (fixed: Leading | undefined): Leading | undefined => {
  const location = useLocation();
  const navigate = useNavigate();
  const address = `${location.pathname}${location.search}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the same address can stand at two places.
  useLayoutEffect(() => {
    visited.set(placeInHistory(), address);
  }, [address, location.key]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: as above.
  const previous = useMemo(() => {
    const place = placeInHistory();
    let steps = 1;
    // A replaced screen can leave the same address twice in a row.
    while (steps <= place && visited.get(place - steps) === address) steps += 1;
    return steps <= place ? { steps, label: nameOf(visited.get(place - steps)) } : null;
  }, [address, location.key]);

  if (fixed?.to === undefined || !previous) return fixed;
  return { label: previous.label, onClick: () => void navigate(-previous.steps) };
};
