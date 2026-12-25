/** A value outside of React that components can follow with `useSyncExternalStore`. */
export interface Readable<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
}

export interface Value<T> extends Readable<T> {
  set(next: T): void;
}

export const createValue = <T>(initial: T): Value<T> => {
  const listeners = new Set<() => void>();
  let current = initial;
  return {
    get: () => current,
    set(next) {
      current = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/**
 * Runs `work` once at a time. A call during a run makes it run once more, and the promise covers that run
 * too, so that a caller always gets a result that is newer than its call.
 */
export const oneAtATime = (work: () => Promise<void>): (() => Promise<void>) => {
  let running: Promise<void> | null = null;
  let again = false;
  const loop = async () => {
    do {
      again = false;
      await work();
    } while (again);
  };
  return () => {
    again = running !== null;
    running ??= loop().finally(() => {
      running = null;
    });
    return running;
  };
};
