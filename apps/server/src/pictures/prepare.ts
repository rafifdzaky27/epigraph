import { ApiError, BACKDROP_MAX_LENGTH, type Palette } from '@epigraph/shared';
import sharp from 'sharp';

const MAX_PIXELS = 50_000_000;
const THUMB_WIDTH = 400;
const SCREEN_SIZE = 1600;
const BLUR_SIZE = 24;
/** Shown behind transparent pictures. */
const DARK = '#14161a';

/** A picture that was decoded, with everything that is stored about it. */
export interface Prepared {
  /** The bytes as they came. */
  original: Uint8Array;
  mime: string;
  width: number;
  height: number;
  /** WebP. */
  blur: Buffer;
  thumb: Buffer;
  screen: Buffer;
  palette: Palette;
  /** 64 bits as hex, see `distance`. */
  phash: string;
}

/** The type by content. The server of a picture is not always right, and SVG can hold scripts. */
export const pictureType = (data: Uint8Array): string | null => {
  const start = Buffer.from(data.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (start.startsWith('GIF8')) return 'image/gif';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  return /^....ftypavi[fs]/s.test(start) ? 'image/avif' : null;
};

const open = (data: Uint8Array) =>
  sharp(data, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).autoOrient().flatten({ background: DARK });

type Rgb = [number, number, number];

const toHsl = ([r, g, b]: Rgb): Rgb => {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const light = (max + min) / 2;
  const range = max - min;
  if (range === 0) return [0, 0, light];
  const saturation = range / (1 - Math.abs(2 * light - 1));
  let hue = (red - green) / range + 4;
  if (max === red) hue = ((green - blue) / range + 6) % 6;
  else if (max === green) hue = (blue - red) / range + 2;
  return [hue * 60, saturation, light];
};

const toHex = (hue: number, saturation: number, light: number): string => {
  const part = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = light - saturation * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
};

const HUE_STEPS = 24;
/** The gold of the logo, for a picture without any colour. */
const GOLD = '#f2bc6b';

/**
 * The page takes the average colour of the picture, dark and quiet. The accent is its most vivid colour, which
 * is often a small part of it: the sunset and not the large pale sky. Lightness is fixed, so that light text
 * is always readable on the page.
 */
const paletteOf = (pixels: Buffer): Palette => {
  const count = pixels.length / 3;
  const sum: Rgb = [0, 0, 0];
  const hues = Array.from({ length: HUE_STEPS }, () => ({ weight: 0, saturation: 0, x: 0, y: 0 }));
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const pixel: Rgb = [pixels[i] as number, pixels[i + 1] as number, pixels[i + 2] as number];
    for (const part of [0, 1, 2] as const) sum[part] += pixel[part];
    const [hue, saturation, light] = toHsl(pixel);
    // Colour that is nearly black or nearly white is not seen as colour.
    const weight = saturation * (1 - Math.abs(2 * light - 1));
    const step = hues[Math.floor((hue / 360) * HUE_STEPS) % HUE_STEPS] as (typeof hues)[number];
    step.weight += weight;
    step.saturation += weight * saturation;
    step.x += weight * Math.cos((hue * Math.PI) / 180);
    step.y += weight * Math.sin((hue * Math.PI) / 180);
  }
  const [pageHue, pageSaturation] = toHsl(sum.map((part) => part / count) as Rgb);
  const quiet = Math.min(pageSaturation * 1.7, 0.3);
  const vivid = hues
    .filter(({ weight }) => weight / count >= 0.01)
    .map(({ weight, saturation, x, y }) => ({
      hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
      saturation: saturation / weight,
      strength: weight * (saturation / weight) ** 2,
    }))
    .reduce<{ hue: number; saturation: number; strength: number } | null>(
      (best, item) => (best && best.strength >= item.strength ? best : item),
      null,
    );
  return {
    background: toHex(pageHue, quiet, 0.086),
    glow: toHex(pageHue, quiet, 0.19),
    accent: vivid ? toHex(vivid.hue, Math.min(Math.max(vivid.saturation, 0.55), 0.85), 0.68) : GOLD,
  };
};

/** One bit per pixel of an 8 by 8 picture: is it brighter than its neighbour? */
const hashOf = (pixels: Buffer): string => {
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const at = y * 9 + x;
      bits = (bits << 1n) | ((pixels[at] as number) > (pixels[at + 1] as number) ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
};

/** How different two pictures look, from 0 to 64. Below about 8 they are copies of each other. */
export const distance = (a: string, b: string): number => {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  for (; bits > 0n; bits &= bits - 1n) count += 1;
  return count;
};

/** Checks and decodes a picture and makes the smaller copies. Throws image_unavailable for anything else. */
export const preparePicture = async (data: Uint8Array): Promise<Prepared> => {
  const mime = pictureType(data);
  if (!mime) throw new ApiError('image_unavailable');
  try {
    const { data: screen, info } = await open(data)
      .resize(SCREEN_SIZE, SCREEN_SIZE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const size = (await sharp(data, { limitInputPixels: MAX_PIXELS }).metadata()).autoOrient;
    // The others start from the smaller copy, so that a large picture is decoded only once.
    const small = sharp(screen);
    const [thumb, blur, colours, grey] = await Promise.all([
      small.clone().resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
      small
        .clone()
        .resize(BLUR_SIZE, BLUR_SIZE, { fit: 'inside' })
        .blur(1.2)
        .webp({ quality: 60 })
        .toBuffer(),
      small.clone().resize(48, 48, { fit: 'fill' }).toColourspace('srgb').raw().toBuffer(),
      small.clone().resize(9, 8, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer(),
    ]);
    return {
      original: data,
      mime,
      width: size.width ?? info.width,
      height: size.height ?? info.height,
      blur,
      thumb,
      screen,
      palette: paletteOf(colours),
      phash: hashOf(grey),
    };
  } catch {
    throw new ApiError('image_unavailable');
  }
};

/** A JPEG no larger than `size` on its longer side, for an AI. */
export const smallJpeg = (data: Uint8Array, size: number): Promise<Buffer> =>
  sharp(data)
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();

/** The colours of a stored copy of a picture. */
export const paletteOfCopy = async (data: Uint8Array): Promise<Palette> =>
  paletteOf(
    await sharp(data).resize(48, 48, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer(),
  );

/** Colours and the tiny blurred data URL for the page background. */
export const describePicture = async (data: Uint8Array): Promise<{ palette: Palette; backdrop: string }> => {
  const { palette, blur } = await preparePicture(data);
  const backdrop = `data:image/webp;base64,${blur.toString('base64')}`;
  if (backdrop.length > BACKDROP_MAX_LENGTH) throw new Error('The blurred copy is too large');
  return { palette, backdrop };
};
