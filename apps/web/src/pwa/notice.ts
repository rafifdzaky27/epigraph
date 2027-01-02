import type { PushMessage } from '@epigraph/shared';

const WINDOWS = { session: 'usage for these hours', week: 'weekly usage', other: 'usage' } as const;

const read = (text: string): PushMessage | null => {
  try {
    return JSON.parse(text) as PushMessage;
  } catch {
    return null;
  }
};

const isToday = (time: Date) => time.toDateString() === new Date().toDateString();

/** The words of a notification, in the time of this device. */
export const noticeOf = (text: string): { title: string; body: string } => {
  const message = read(text);
  if (message?.type === 'limit') {
    const resets = new Date(message.resetsAt);
    const clock = resets.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const day = isToday(resets) ? 'today' : `on ${resets.toLocaleDateString('en', { weekday: 'long' })}`;
    const share = Math.min(100, Math.round(message.used * 100));
    return {
      title: share >= 100 ? `${message.name} is used up` : `${message.name} is nearly used up`,
      body: `${share}% of the ${WINDOWS[message.window]} is gone. It resets ${day} at ${clock}.`,
    };
  }
  if (message?.type === 'welcome') {
    return {
      title: 'Notifications are on',
      body: 'Epigraph tells you here when its AI is nearly used up.',
    };
  }
  // From a newer server.
  return { title: 'Epigraph', body: 'There is something new in Settings.' };
};
