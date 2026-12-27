import { useSyncExternalStore } from 'react';

/** Joins the class names that are set. */
export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(' ');

/** By the size of the window only, so that a narrow split view on a tablet gets the phone layout. */
export type Layout = 'phone' | 'medium' | 'wide' | 'laptop';

const QUERIES: [Layout, string][] = [
  ['laptop', '(min-width: 1360px) and (min-height: 500px)'],
  ['wide', '(min-width: 1024px) and (min-height: 500px)'],
  ['medium', '(min-width: 768px) and (min-height: 500px)'],
];

const hasMedia = () => typeof window.matchMedia === 'function';

const currentLayout = (): Layout =>
  (hasMedia() && QUERIES.find(([, query]) => window.matchMedia(query).matches)?.[0]) || 'phone';

const watchLayout = (listener: () => void) => {
  if (!hasMedia()) return () => undefined;
  const lists = QUERIES.map(([, query]) => window.matchMedia(query));
  for (const list of lists) list.addEventListener('change', listener);
  return () => {
    for (const list of lists) list.removeEventListener('change', listener);
  };
};

export const useLayout = (): Layout => useSyncExternalStore(watchLayout, currentLayout);

/** True where a list stands beside its detail. */
export const useIsWide = (): boolean => {
  const layout = useLayout();
  return layout === 'wide' || layout === 'laptop';
};

/** "23 January" */
export const formatDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/** "18:40" today, "Mon 18:40" on another day. */
export const formatMoment = (iso: string, now = new Date()): string => {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
};
