import { type AiStatus, ApiError, api, type Id, isNearlyUsed, now, type PushMessage } from '@epigraph/shared';
import type { Db } from '../db/index';
import { type App, route } from '../http/route';
import { aiStatus } from '../jobs/index';
import { painterOf } from '../pictures/index';
import type { Services } from '../services';
import { authorization, createServerKeys, encrypt, type ServerKeys } from './message';

type LimitWindow = AiStatus['windows'][number];

interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const WATCH_MS = 60_000;
const SEND_MS = 10_000;
/** A message about a limit says nothing any more once a session is over. */
const KEEP_S = 4 * 60 * 60;
/** The push services want some address. It says nothing about who runs this server. */
const CONTACT = 'https://example.com';

/** The keys have to stay the same, or every device would have to subscribe again. */
const serverKeys = (db: Db): ServerKeys => {
  const read = db.prepare<[], ServerKeys>(
    'SELECT public_key AS publicKey, private_key AS privateKey FROM push_keys WHERE id = 1',
  );
  const known = read.get();
  if (known) return known;
  const keys = createServerKeys();
  db.prepare('INSERT INTO push_keys (id, public_key, private_key) VALUES (1, ?, ?)').run(
    keys.publicKey,
    keys.privateKey,
  );
  return keys;
};

/** True when the push service took the message. */
const send = async (db: Db, to: Subscription, message: PushMessage): Promise<boolean> => {
  try {
    const response = await fetch(to.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(SEND_MS),
      headers: {
        authorization: authorization(to.endpoint, serverKeys(db), CONTACT),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(KEEP_S),
      },
      body: new Uint8Array(encrypt(JSON.stringify(message), to)),
    });
    await response.body?.cancel();
    // The app was removed from the device, or its notifications were turned off there.
    if (response.status === 404 || response.status === 410) {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(to.endpoint);
    } else if (!response.ok) console.error(`A push service answered ${response.status}`);
    return response.ok;
  } catch (error) {
    // The address of a device is a secret, so only the kind of error is written down.
    console.error(`A push service did not answer: ${error instanceof Error ? error.name : 'unknown'}`);
    return false;
  }
};

/** The limits of every AI that works here, each account once. */
const limitsOf = (services: Services): Map<string, LimitWindow[]> => {
  const text = aiStatus(services);
  const painter = painterOf(services);
  const limits = new Map<string, LimitWindow[]>();
  const drawn = painter?.account();
  if (painter && drawn) limits.set(painter.title, drawn.windows);
  return limits.set(text.name ?? services.engine.title, text.windows);
};

/** Tells every reader once about each limit that is nearly used up, and again only after it was reset. */
export const tellLimits = async (services: Services): Promise<void> => {
  const { db } = services;
  const to = db
    .prepare<[], Subscription & { ownerId: Id }>(
      'SELECT endpoint, p256dh, auth, owner_id AS ownerId FROM push_subscriptions',
    )
    .all();
  if (to.length === 0) return;
  const wasTold = db
    .prepare<[Id, string, string, string], number>(
      'SELECT 1 FROM push_notices WHERE owner_id = ? AND engine = ? AND window = ? AND resets_at > ?',
    )
    .pluck();
  const told = db.prepare(
    `INSERT INTO push_notices (owner_id, engine, window, resets_at, sent_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET resets_at = excluded.resets_at, sent_at = excluded.sent_at`,
  );
  for (const [name, windows] of limitsOf(services)) {
    for (const window of windows) {
      if (!isNearlyUsed(window) || window.resetsAt === null) continue;
      const { resetsAt, used } = window;
      for (const ownerId of new Set(to.map((item) => item.ownerId))) {
        if (wasTold.get(ownerId, name, window.name, now())) continue;
        const message: PushMessage = { type: 'limit', name, window: window.name, used, resetsAt };
        const devices = to.filter((item) => item.ownerId === ownerId);
        const sent = await Promise.all(devices.map((device) => send(db, device, message)));
        // When no service could be reached, the next look tries again.
        if (sent.includes(true)) told.run(ownerId, name, window.name, resetsAt, now());
      }
    }
  }
};

/** Looks at the limits that are known already, which asks no AI for anything. */
export const watchLimits = (services: Services): void => {
  let isBusy = false;
  setInterval(() => {
    if (isBusy) return;
    isBusy = true;
    tellLimits(services)
      .catch((error) => console.error(error))
      .finally(() => {
        isBusy = false;
      });
  }, WATCH_MS).unref();
};

export const pushRoutes = (app: App, { db }: Services): void => {
  route(app, api.pushKey, () => ({ publicKey: serverKeys(db).publicKey }));

  route(app, api.subscribePush, async ({ ownerId, body: { endpoint, keys } }) => {
    db.prepare(
      `INSERT INTO push_subscriptions (endpoint, owner_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET owner_id = excluded.owner_id, p256dh = excluded.p256dh,
         auth = excluded.auth`,
    ).run(endpoint, ownerId, keys.p256dh, keys.auth, now());
    // The first message shows that everything between here and the device works.
    if (await send(db, { endpoint, ...keys }, { type: 'welcome' })) return { ok: true as const };
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    throw new ApiError('push_refused');
  });

  route(app, api.unsubscribePush, ({ ownerId, body: { endpoint } }) => {
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').run(endpoint, ownerId);
    return { ok: true as const };
  });
};
