import { afterEach, beforeEach } from 'vitest';

type Listen = EventTarget['addEventListener'];

/** Removes what the code under test hangs on the page, so that one test does not reach into the next. */
export const removePageListeners = (): void => {
  const undo: (() => void)[] = [];
  beforeEach(() => {
    for (const target of [document, window] as EventTarget[]) {
      const original: Listen = target.addEventListener;
      target.addEventListener = (...input: Parameters<Listen>) => {
        original.apply(target, input);
        undo.push(() => target.removeEventListener(...input));
      };
      undo.push(() => {
        target.addEventListener = original;
      });
    }
  });
  afterEach(() => {
    for (const step of undo.splice(0)) step();
  });
};
