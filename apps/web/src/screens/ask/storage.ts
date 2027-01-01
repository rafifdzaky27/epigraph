import type { Chapter, Id, Question } from '@epigraph/shared';
import { useMemo, useSyncExternalStore } from 'react';
import { type Draft, readItem, useDraft, writeItem } from '../../ui';

/** A question that was sent from here and that the server has not confirmed yet. */
export interface Unsent {
  key: string;
  text: string;
  /** Questions that existed when it was sent, to recognise it once it arrives. */
  knownIds: Id[];
  sending: boolean;
  /** Chapters that a suggested question was made from. Missing for the reader's own words. */
  deps?: Id[];
}

/** The question that waits in the field. The first screen of the book opens it. */
export const useQuestionDraft = (bookId: Id, chapters: readonly Chapter[]): Draft<string> => {
  const ticked = useMemo(() => new Set(chapters.filter(({ read }) => read).map(({ id }) => id)), [chapters]);
  return useDraft<string>(`ask.${bookId}`, ticked);
};

/** One reader and one book. */
export const placeOf = (userId: Id, bookId: Id): string => `${userId}.${bookId}`;

const suggestedKey = (place: string) => `epigraph.ask.suggested.${place}`;

/**
 * The chapters behind the suggested questions that were asked on this device, by question. A suggestion is
 * text from the book, so it is not shown while one of them is not ticked. The server keeps no such list.
 */
export const suggestedDeps = (place: string): Record<Id, Id[]> => {
  try {
    return JSON.parse(readItem(suggestedKey(place)) ?? '{}') as Record<Id, Id[]>;
  } catch {
    return {};
  }
};

/** True while every chapter behind a question is ticked. A question of another book has its own list. */
export const isShown = (userId: Id, question: Question, read: readonly Chapter[]): boolean => {
  const deps = suggestedDeps(placeOf(userId, question.bookId))[question.id] ?? [];
  return deps.every((id) => read.some((chapter) => chapter.id === id));
};

export const rememberSuggested = (place: string, questionId: Id, deps: Id[]): void =>
  writeItem(suggestedKey(place), JSON.stringify({ ...suggestedDeps(place), [questionId]: deps }));

const unsentKey = (place: string) => `epigraph.ask.unsent.${place}`;

const cache = new Map<string, Unsent[]>();
const listeners = new Set<() => void>();

const load = (place: string): Unsent[] => {
  try {
    const stored = JSON.parse(readItem(unsentKey(place)) ?? '[]') as Unsent[];
    // Nothing is still on its way after the page was loaded again.
    return stored.map((entry) => ({ ...entry, sending: false }));
  } catch {
    return [];
  }
};

export const unsentOf = (place: string): Unsent[] => {
  let list = cache.get(place);
  if (!list) {
    list = load(place);
    cache.set(place, list);
  }
  return list;
};

const setUnsent = (place: string, list: Unsent[]) => {
  cache.set(place, list);
  writeItem(unsentKey(place), list.length > 0 ? JSON.stringify(list) : null);
  for (const listener of listeners) listener();
};

export const putUnsent = (place: string, entry: Unsent): void => {
  const list = unsentOf(place);
  const known = list.some((item) => item.key === entry.key);
  setUnsent(place, known ? list.map((item) => (item.key === entry.key ? entry : item)) : [...list, entry]);
};

export const dropUnsent = (place: string, key: string): void =>
  setUnsent(
    place,
    unsentOf(place).filter((item) => item.key !== key),
  );

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useUnsent = (place: string): Unsent[] => useSyncExternalStore(subscribe, () => unsentOf(place));
