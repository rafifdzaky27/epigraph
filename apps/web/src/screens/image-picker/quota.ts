import { GENERATED_PER_REQUEST, type PictureQuota } from '@epigraph/shared';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

export interface PicturesLeft {
  /** In pictures. The server counts requests, and each one makes several pictures. */
  left: number;
  used: number;
  limit: number;
  /** "07:00". It is never more than a day away, so the day is not named. Null when nothing was used. */
  resets: string | null;
  /** The time of the next try, while the image service itself refuses. */
  refused: string | null;
}

export const picturesLeft = (quota: PictureQuota, now = new Date()): PicturesLeft => {
  // The copy on the device can be from before the last reset.
  const used = Date.parse(quota.resetsAt) <= now.getTime() ? 0 : Math.min(quota.used, quota.limit);
  const refusedUntil = Date.parse(quota.refusedUntil ?? '');
  const isRefused = refusedUntil > now.getTime();
  return {
    left: isRefused ? 0 : (quota.limit - used) * GENERATED_PER_REQUEST,
    used: used * GENERATED_PER_REQUEST,
    limit: quota.limit * GENERATED_PER_REQUEST,
    resets: used > 0 ? TIME.format(Date.parse(quota.resetsAt)) : null,
    refused: isRefused ? TIME.format(refusedUntil) : null,
  };
};
