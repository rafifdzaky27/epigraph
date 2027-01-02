import { createPublicKey, verify } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestServices } from '../testing/index';
import { tellLimits } from './index';
import { authorization, createServerKeys, encrypt } from './message';

// The example of RFC 8291, appendix A.
const DEVICE = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const endpoint = 'https://web.push.apple.com/device-one';
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

let answer = 201;
const sent = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: answer }));
beforeEach(() => {
  answer = 201;
  sent.mockClear();
  vi.stubGlobal('fetch', sent);
});
afterEach(() => vi.unstubAllGlobals());

it('encrypts as the example of the standard does', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', DEVICE, {
    salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
    privateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
  });
  expect(body.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

it('signs who sends it, for one push service', () => {
  const keys = createServerKeys();
  const [, token = '', key] =
    /^vapid t=(.+), k=(.+)$/.exec(authorization(endpoint, keys, 'https://example.com')) ?? [];
  const [head, claims, signature = ''] = token.split('.');
  expect(key).toBe(keys.publicKey);
  expect(JSON.parse(Buffer.from(claims ?? '', 'base64url').toString())).toMatchObject({
    aud: 'https://web.push.apple.com',
    sub: 'https://example.com',
  });
  const point = Buffer.from(keys.publicKey, 'base64url');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33).toString('base64url'),
  };
  const publicKey = createPublicKey({ format: 'jwk', key: jwk });
  const isReal = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  );
  expect(isReal).toBe(true);
});

const post = (app: ReturnType<typeof createTestServices>['app'], path: string, body: object) =>
  app.request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const withDevice = async () => {
  const test = createTestServices();
  expect((await post(test.app, '/api/push', { endpoint, keys: DEVICE })).status).toBe(200);
  sent.mockClear();
  const setUsed = (used: number, resetsAt = inHours(2), name = 'session') =>
    test.db
      .prepare(
        `INSERT INTO engine_state (engine, state, resets_at, windows, checked_at) VALUES (?, 'ok', NULL, ?, ?)
         ON CONFLICT (engine) DO UPDATE SET windows = excluded.windows`,
      )
      .run(test.services.engine.name, JSON.stringify([{ name, used, resetsAt }]), inHours(0));
  const count = () => test.db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get();
  return { ...test, setUsed, count };
};

it('keeps a device only when its push service takes the first message', async () => {
  const { app, db } = createTestServices();
  answer = 403;
  expect((await post(app, '/api/push', { endpoint, keys: DEVICE })).status).toBe(503);
  expect(db.prepare('SELECT count(*) FROM push_subscriptions').pluck().get()).toBe(0);
  const elsewhere = { endpoint: 'https://192.168.0.1/device', keys: DEVICE };
  expect((await post(app, '/api/push', elsewhere)).status).toBe(400);
  expect(sent).toHaveBeenCalledTimes(1);
});

it('tells about a limit once, and again after the reset', async () => {
  const { services, setUsed, db } = await withDevice();
  setUsed(0.79);
  await tellLimits(services);
  expect(sent).not.toHaveBeenCalled();
  setUsed(0.81);
  await tellLimits(services);
  setUsed(0.97, inHours(2.01));
  await tellLimits(services);
  expect(sent).toHaveBeenCalledTimes(1);
  // The next session, which is nearly used up as well.
  db.prepare('UPDATE push_notices SET resets_at = ?').run(inHours(-1));
  await tellLimits(services);
  expect(sent).toHaveBeenCalledTimes(2);
  setUsed(0.85, inHours(50), 'week');
  await tellLimits(services);
  expect(sent).toHaveBeenCalledTimes(2);
});

it('tries again when no service could be reached, and forgets a device that is gone', async () => {
  const { services, setUsed, count } = await withDevice();
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  setUsed(0.9);
  answer = 500;
  await tellLimits(services);
  expect(count()).toBe(1);
  answer = 410;
  await tellLimits(services);
  expect(sent).toHaveBeenCalledTimes(2);
  expect(count()).toBe(0);
  quiet.mockRestore();
});

it('stops when the reader turns it off', async () => {
  const { app, services, setUsed, count } = await withDevice();
  expect((await post(app, '/api/push/remove', { endpoint })).status).toBe(200);
  expect(count()).toBe(0);
  setUsed(0.9);
  await tellLimits(services);
  expect(sent).not.toHaveBeenCalled();
});
