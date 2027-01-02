import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/** Web Push with what Node brings along: RFC 8291 for the content, RFC 8292 for who sends it. */

const CURVE = 'prime256v1';
const decode = (text: string) => Buffer.from(text, 'base64url');
const json = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

export interface ServerKeys {
  publicKey: string;
  privateKey: string;
}

export const createServerKeys = (): ServerKeys => {
  const { d, x, y } = generateKeyPairSync('ec', { namedCurve: CURVE }).privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), decode(x as string), decode(y as string)]);
  return { publicKey: point.toString('base64url'), privateKey: d as string };
};

const derive = (secret: Buffer, salt: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', secret, salt, info, length));

/** Encrypts a short text so that only one device can read it. `once` is for the example in the RFC. */
export const encrypt = (
  text: string,
  device: { p256dh: string; auth: string },
  once: { salt: Buffer; privateKey: Buffer | null } = { salt: randomBytes(16), privateKey: null },
): Buffer => {
  const ours = createECDH(CURVE);
  if (once.privateKey) ours.setPrivateKey(once.privateKey);
  else ours.generateKeys();
  const sender = ours.getPublicKey();
  const receiver = decode(device.p256dh);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender]);
  const secret = derive(ours.computeSecret(receiver), decode(device.auth), info, 32);
  const key = derive(secret, once.salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = derive(secret, once.salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096);
  head.writeUInt8(sender.length, 4);
  // The 2 marks the last record, and there is only one.
  const content = Buffer.concat([cipher.update(text), cipher.update(Buffer.from([2])), cipher.final()]);
  return Buffer.concat([once.salt, head, sender, content, cipher.getAuthTag()]);
};

const TOKEN_S = 12 * 60 * 60;

/** Names this server to a push service. `contact` is an address that the service may show its own people. */
export const authorization = (
  endpoint: string,
  { publicKey, privateKey }: ServerKeys,
  contact: string,
): string => {
  const point = decode(publicKey);
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: privateKey,
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  });
  const exp = Math.floor(Date.now() / 1000) + TOKEN_S;
  const claims = `${json({ typ: 'JWT', alg: 'ES256' })}.${json({ aud: new URL(endpoint).origin, exp, sub: contact })}`;
  const signature = sign('sha256', Buffer.from(claims), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${claims}.${signature.toString('base64url')}, k=${publicKey}`;
};
