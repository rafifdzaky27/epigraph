import { zlibSync } from 'fflate';

/** Generated pictures, so that the repository holds no artwork. */

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

type Rgb = [number, number, number];

export const encodePng = (
  width: number,
  height: number,
  pixel: (x: number, y: number) => Rgb,
): Uint8Array => {
  const raw = new Uint8Array(height * (width * 3 + 1));
  let at = 0;
  for (let y = 0; y < height; y++) {
    raw[at++] = 0;
    for (let x = 0; x < width; x++) for (const value of pixel(x, y)) raw[at++] = value;
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(data.length + 12);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
};

export type FixtureImage = 'cover' | 'bird' | 'map' | 'ornament' | 'portrait' | 'blur';

const NIGHT: Rgb = [18, 28, 44];
const LAMP: Rgb = [240, 190, 90];
const SEA: Rgb = [38, 74, 92];
const PAPER: Rgb = [224, 214, 190];
const INK: Rgb = [60, 52, 44];

const inCircle = (x: number, y: number, cx: number, cy: number, r: number) =>
  (x - cx) ** 2 + (y - cy) ** 2 < r ** 2;

const painters: Record<FixtureImage, () => Uint8Array> = {
  cover: () =>
    encodePng(400, 600, (x, y) => {
      if (inCircle(x, y, 200, 180, 40)) return LAMP;
      if (x > 180 && x < 220 && y > 200 && y < 420) return PAPER;
      return y > 420 ? SEA : NIGHT;
    }),
  bird: () =>
    encodePng(480, 360, (x, y) =>
      inCircle(x, y, 240, 180, 90) || (y > 170 && y < 190 && x > 320 && x < 420) ? INK : PAPER,
    ),
  map: () =>
    encodePng(640, 480, (x, y) => {
      if (inCircle(x, y, 320, 110, 45) || y > 400) return PAPER;
      return (x + y) % 32 < 2 ? NIGHT : SEA;
    }),
  /** Small decoration below every chapter heading. An importer must skip it. */
  ornament: () => encodePng(48, 12, (x, y) => (Math.abs(y - 6) < 2 && x % 12 < 8 ? INK : PAPER)),
  /** Stands in for fan art and generated pictures. It is not part of the EPUB. */
  portrait: () => encodePng(400, 500, (x, y) => (inCircle(x, y, 200, 200, 90) ? PAPER : y > 330 ? INK : SEA)),
  /** Stands in for the blurred copy of any picture and for the page background. */
  blur: () => encodePng(8, 12, (_, y) => [18 + y * 2, 28 + y * 4, 44 + y * 4]),
};

const cache = new Map<FixtureImage, Uint8Array>();

export const fixtureImage = (name: FixtureImage): Uint8Array => {
  const known = cache.get(name);
  if (known) return known;
  const png = painters[name]();
  cache.set(name, png);
  return png;
};

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export const fixtureDataUrl = (name: FixtureImage): string => {
  const bytes = fixtureImage(name);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += BASE64[(n >> 18) & 63];
    out += BASE64[(n >> 12) & 63];
    out += left > 1 ? BASE64[(n >> 6) & 63] : '=';
    out += left > 2 ? BASE64[n & 63] : '=';
  }
  return `data:image/png;base64,${out}`;
};
