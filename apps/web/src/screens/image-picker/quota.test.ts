import { expect, it } from 'vitest';
import { picturesLeft } from './quota';

const quota = { used: 5, limit: 20, resetsAt: '2026-03-02T00:00:00.000Z' };

it('counts pictures, not requests, and names the reset in local time', () => {
  const now = new Date('2026-03-01T15:00:00.000Z');
  expect(picturesLeft(quota, now)).toEqual({
    left: 60,
    used: 20,
    limit: 80,
    resets: expect.stringMatching(/^\d\d:\d\d$/),
    refused: null,
  });
  expect(picturesLeft({ ...quota, used: 23 }, now).left).toBe(0);
});

it('starts again when the reset has passed since the last sync', () => {
  const now = new Date('2026-03-03T05:00:00.000Z');
  expect(picturesLeft({ ...quota, used: 20 }, now)).toMatchObject({
    left: 80,
    used: 0,
    resets: null,
  });
});

it('has nothing left while the image service refuses, however few were made', () => {
  const now = new Date('2026-03-01T15:00:00.000Z');
  const refused = { ...quota, refusedUntil: '2026-03-01T15:40:00.000Z' };
  expect(picturesLeft(refused, now)).toMatchObject({
    left: 0,
    used: 20,
    refused: expect.stringMatching(/^\d\d:40$/),
  });
  expect(picturesLeft(refused, new Date('2026-03-01T15:41:00.000Z'))).toMatchObject({
    left: 60,
    refused: null,
  });
});
