import { z } from 'zod';
import type { AiStatus } from './status';

/** The push services of the browsers. The server sends to no other address. */
const SERVICES = [
  /^[\w.-]+\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^[\w.-]+\.push\.services\.mozilla\.com$/,
  /^[\w.-]+\.notify\.windows\.com$/,
];

type LimitWindow = AiStatus['windows'][number];

/** An address with a port or a user name does not match. */
const isPushService = (address: string): boolean => {
  const host = /^https:\/\/([\w.-]+)\//.exec(address)?.[1];
  return host !== undefined && SERVICES.some((service) => service.test(host));
};

/** Where a device gets its notifications, as its browser describes it. */
export const PushSubscriptionInput = z.object({
  endpoint: z.string().max(2000).refine(isPushService),
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/),
    auth: z.string().regex(/^[\w-]{22}(==)?$/),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

/** What is sent to a device. Its worker writes the words, because only the device knows its time zone. */
export const PushMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome') }),
  z.object({
    type: z.literal('limit'),
    /** The AI, as the reader knows it. */
    name: z.string(),
    window: z.enum(['session', 'week', 'other']),
    used: z.number(),
    resetsAt: z.string(),
  }),
]);
export type PushMessage = z.infer<typeof PushMessage>;

/** From this share on a limit is nearly used up. A week lasts longer, so its last tenth is still useful. */
const NEARLY = { session: 0.8, week: 0.9, other: 0.9 } as const;

export const isNearlyUsed = ({ name, used, resetsAt }: LimitWindow): boolean =>
  resetsAt !== null && Date.parse(resetsAt) > Date.now() && used >= NEARLY[name];
