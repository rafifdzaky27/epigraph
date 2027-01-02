import type { PushMessage } from '@epigraph/shared';
import { expect, it } from 'vitest';
import { noticeOf } from './notice';

const say = (message: PushMessage) => noticeOf(JSON.stringify(message));

it('says what is nearly gone and when it comes back, in the time of the device', () => {
  const resets = new Date();
  resets.setHours(23, 5, 0, 0);
  const limit = {
    type: 'limit',
    name: 'Claude',
    window: 'session',
    used: 0.834,
    resetsAt: resets.toISOString(),
  } as const;
  expect(say(limit)).toEqual({
    title: 'Claude is nearly used up',
    body: '83% of the usage for these hours is gone. It resets today at 23:05.',
  });
  resets.setDate(resets.getDate() + 3);
  const week = say({ ...limit, window: 'week', used: 1, resetsAt: resets.toISOString() });
  expect(week.title).toBe('Claude is used up');
  expect(week.body).toMatch(/^100% of the weekly usage is gone\. It resets on \w+day at 23:05\.$/);
});

it('always has words, because iOS wants to see something for every message', () => {
  expect(noticeOf('').title).toBe('Epigraph');
  expect(noticeOf('{"type":"later"}').body).not.toBe('');
  expect(say({ type: 'welcome' }).title).toBe('Notifications are on');
});
