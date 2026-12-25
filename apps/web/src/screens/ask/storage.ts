import type { Id } from '@epigraph/shared';
import { useSyncExternalStore } from 'react';

/** A question that was sent from here and that the server has not confirmed yet. */
export interface Unsent {
  key: string;
  text: string;
  /** Questions that existed when it was sent, to recognise it once it arrives. */
  knownIds: Id[];
  sending: boolean;
}

const draftKey = (bookId: Id) => `epigraph.ask.draft.${bookId}`;
const unsentKey = (bookId: Id) => `epigraph.ask.unsent.${bookId}`;

// Holds what the browser refuses to store, for as long as the page is open.
const memory = new Map<string, string>();

const readItem = (key: string): string | null => {
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
};

const writeItem = (key: string, value: string | null) => {
  memory.delete(key);
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    if (value) memory.set(key, value);
  }
};

export const loadDraft = (bookId: Id): string => readItem(draftKey(bookId)) ?? '';
export const saveDraft = (bookId: Id, text: string): void => writeItem(draftKey(bookId), text || null);

const cache = new Map<Id, Unsent[]>();
const listeners = new Set<() => void>();

const load = (bookId: Id): Unsent[] => {
  try {
    const stored = JSON.parse(readItem(unsentKey(bookId)) ?? '[]') as Unsent[];
    // Nothing is still on its way after the page was loaded again.
    return stored.map((entry) => ({ ...entry, sending: false }));
  } catch {
    return [];
  }
};

export const unsentOf = (bookId: Id): Unsent[] => {
  let list = cache.get(bookId);
  if (!list) {
    list = load(bookId);
    cache.set(bookId, list);
  }
  return list;
};

const setUnsent = (bookId: Id, list: Unsent[]) => {
  cache.set(bookId, list);
  writeItem(unsentKey(bookId), list.length > 0 ? JSON.stringify(list) : null);
  for (const listener of listeners) listener();
};

export const putUnsent = (bookId: Id, entry: Unsent): void => {
  const list = unsentOf(bookId);
  const known = list.some((item) => item.key === entry.key);
  setUnsent(bookId, known ? list.map((item) => (item.key === entry.key ? entry : item)) : [...list, entry]);
};

export const dropUnsent = (bookId: Id, key: string): void =>
  setUnsent(
    bookId,
    unsentOf(bookId).filter((item) => item.key !== key),
  );

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useUnsent = (bookId: Id): Unsent[] => useSyncExternalStore(subscribe, () => unsentOf(bookId));
