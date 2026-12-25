import { useSyncExternalStore } from 'react';
import type { AppUpdate } from '../pwa';

let current: AppUpdate | null = null;
const listeners = new Set<() => void>();

/** Passed to `registerServiceWorker`. */
export const announceUpdate = (update: AppUpdate): void => {
  current = update;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** A new version that waits for the reader, or null. */
export const useAppUpdate = (): AppUpdate | null => {
  const update = useSyncExternalStore(subscribe, () => current);
  return update?.available ? update : null;
};
