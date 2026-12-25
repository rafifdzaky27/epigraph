import { GENERATED_PER_REQUEST, type PictureQuota } from '@epigraph/shared';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PicturesLeft {
  /** In pictures. The server counts requests, and each one makes several pictures. */
  left: number;
  used: number;
  limit: number;
  /** "07:00". It is never more than a day away, so the day is not named. */
  resets: string;
}

export const picturesLeft = (quota: PictureQuota, now = new Date()): PicturesLeft => {
  const reset = new Date(quota.resetsAt).getTime();
  // The copy on the device can be from before the last reset.
  const days = Math.max(0, Math.floor((now.getTime() - reset) / DAY_MS) + 1);
  const used = days > 0 ? 0 : Math.min(quota.used, quota.limit);
  return {
    left: (quota.limit - used) * GENERATED_PER_REQUEST,
    used: used * GENERATED_PER_REQUEST,
    limit: quota.limit * GENERATED_PER_REQUEST,
    resets: TIME.format(reset + days * DAY_MS),
  };
};
