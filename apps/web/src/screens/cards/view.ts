import type { Card, CardKind, Id } from '@epigraph/shared';
import { useSyncExternalStore } from 'react';

/** How the reader looks at the cards of a book. It survives opening a card and coming back. */
export interface CardsView {
  kind: CardKind | 'all';
  search: string;
  sort: 'main' | 'updated' | 'name';
}

const START: CardsView = { kind: 'all', search: '', sort: 'main' };
const views = new Map<Id, CardsView>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useCardsView = (bookId: Id): [CardsView, (change: Partial<CardsView>) => void] => {
  const view = useSyncExternalStore(subscribe, () => views.get(bookId) ?? START);
  const change = (next: Partial<CardsView>) => {
    views.set(bookId, { ...(views.get(bookId) ?? START), ...next });
    for (const listener of listeners) listener();
  };
  return [view, change];
};

export const sortCards = (cards: readonly Card[], sort: CardsView['sort']): Card[] =>
  [...cards].sort(
    (a, b) =>
      (sort === 'main' &&
        (Number(b.kind === 'character') - Number(a.kind === 'character') ||
          b.facts.length - a.facts.length)) ||
      (sort === 'updated' && b.updatedAt.localeCompare(a.updatedAt)) ||
      a.name.localeCompare(b.name),
  );

export const isUpdated = (card: Card): boolean => !card.seenAt || card.seenAt < card.updatedAt;

export const SORT_OPTIONS = [
  // Characters come first, and among them whoever the book says most about.
  { value: 'main', label: 'Main first' },
  { value: 'updated', label: 'Newest' },
  { value: 'name', label: 'A to Z' },
] as const;
