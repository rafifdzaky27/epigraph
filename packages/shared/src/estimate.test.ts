import { expect, it } from 'vitest';
import { sessionsUntilReady } from './index';

const batch = { chapters: 58, recaps: 0.7, searches: 0.6, drawings: 1.4, isOneService: false };

it('says in which session everything is ready, with the shares at which work waits', () => {
  // The recaps fill 0.7 of the 0.8 that they may use. The drawings may use half a session at a time.
  expect(sessionsUntilReady(batch)).toEqual({ recaps: 1, pictures: 3 });
  expect(sessionsUntilReady({ ...batch, isOneService: true })).toEqual({ recaps: 1, pictures: 5 });
  // A few chapters do not wait at half.
  expect(sessionsUntilReady({ ...batch, chapters: 5, drawings: 0.7 })).toEqual({ recaps: 1, pictures: 2 });
  expect(sessionsUntilReady({ ...batch, chapters: 1, recaps: 0.02, searches: 0.02, drawings: 0.05 })).toEqual(
    {
      recaps: 1,
      pictures: 1,
    },
  );
});
