import type { Palette } from '@epigraph/shared';

type Rgb = [number, number, number];

const TEXT = '#f5f0e8';
const WHITE = '#ffffff';

const parse = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const format = (rgb: Rgb): string =>
  `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

/** `share` of `a`, the rest is `b`. */
export const mix = (a: string, b: string, share: number): string => {
  const from = parse(a);
  const to = parse(b);
  return format(from.map((value, i) => value * share + (to[i] as number) * (1 - share)) as Rgb);
};

const luminance = (hex: string): number => {
  const [r, g, b] = parse(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG 2 contrast ratio, 1 to 21. */
export const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

/** Moves `colour` towards `end` in small steps until it reaches the ratio against `other`. */
const adjust = (colour: string, end: string, other: string, ratio: number): string => {
  for (let share = 1; share > 0; share -= 0.05) {
    const candidate = mix(colour, end, share);
    if (contrast(candidate, other) >= ratio) return candidate;
  }
  return end;
};

/**
 * All page colours of a book, from the three that the server stores. Every pair stays readable, whatever
 * picture they came from.
 */
export const bookColours = ({ background, glow, accent }: Palette): Record<string, string> => {
  const page = adjust(background, '#000000', TEXT, 13);
  const readableAccent = adjust(accent, WHITE, page, 7);
  const glass = adjust(mix(glow, page, 0.6), page, TEXT, 9);
  return {
    '--color-page': page,
    '--color-page-0': `${page}00`,
    '--color-page-90': `${page}e6`,
    '--color-accent': readableAccent,
    '--color-on-accent': page,
    '--color-highlight': adjust(mix(readableAccent, page, 0.4), page, TEXT, 5),
    '--color-glass': `${glass}99`,
    '--color-glass-solid': glass,
  };
};

/** For books without a picture to take colours from. */
const CLOTHS = ['#b4622b', '#27485a', '#7c2a2e', '#6a4a78', '#3f5b43', '#33586b', '#8f2f24', '#2c2b33'];
const INK = '#fff4e2';

/** Colours of a book on the shelf: its binding, and the title on it. */
export const clothColours = (palette: Palette | null, id: string): { cloth: string; ink: string } => {
  let sum = 0;
  for (const letter of id) sum = (sum + letter.charCodeAt(0)) % CLOTHS.length;
  const base = palette ? mix(palette.glow, palette.accent, 0.7) : (CLOTHS[sum] as string);
  // Higher than 4.5, because the light on the round back makes the cloth brighter.
  return { cloth: adjust(base, '#000000', INK, 6.5), ink: INK };
};
