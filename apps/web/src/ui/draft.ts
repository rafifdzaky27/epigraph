import type { Id } from '@epigraph/shared';
import { useMemo, useSyncExternalStore } from 'react';
import { useSession } from '../data';

// Holds what the browser refuses to store, for as long as the page is open.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

export const readItem = (key: string): string | null => {
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
};

export const writeItem = (key: string, value: string | null): void => {
  memory.delete(key);
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    if (value) memory.set(key, value);
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

interface Entry<T> {
  value: T;
  /** Chapters whose content is in the text. */
  deps: Id[];
}

const parse = <T>(stored: string | null): Entry<T>[] => {
  try {
    return JSON.parse(stored ?? '[]') as Entry<T>[];
  } catch {
    return [];
  }
};

export interface Draft<T> {
  /** Null when nothing waits, or when it shows a chapter that is not ticked. */
  value: T | null;
  deps: readonly Id[];
  /** Call it on every change. `deps` names the chapters whose content the text shows. */
  save(value: T, deps?: readonly Id[]): void;
  /** After saving, or when the reader throws the text away. */
  clear(): void;
}

/**
 * What the reader has typed and not saved yet. It is on the device after every key, so it survives another
 * screen, a reload and a page that the system closed. `target` names what the text is for, so two editors
 * for the same thing share it.
 *
 * A draft with `deps` is only given while all of them are in `ticked`. Until then it waits, and a new text
 * for the same target does not replace it.
 */
export const useDraft = <T>(target: string, ticked?: ReadonlySet<Id>): Draft<T> => {
  const userId = useSession()?.user.id ?? '';
  const key = `epigraph.draft.${userId}.${target}`;
  const stored = useSyncExternalStore(subscribe, () => readItem(key));
  return useMemo(() => {
    const entries = parse<T>(stored);
    const shown = entries.find(({ deps }) => deps.every((id) => ticked?.has(id)));
    const others = entries.filter((entry) => entry !== shown);
    const store = (next: Entry<T>[]) => writeItem(key, next.length > 0 ? JSON.stringify(next) : null);
    return {
      value: shown?.value ?? null,
      deps: shown?.deps ?? [],
      save: (value, deps = []) => store([{ value, deps: [...deps] }, ...others]),
      clear: () => store(others),
    };
  }, [key, stored, ticked]);
};
