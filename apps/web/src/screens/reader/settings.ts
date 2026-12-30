import { useCallback, useState } from 'react';
import { readItem, writeItem } from '../../ui';

export const THEMES = ['epigraph', 'sepia', 'light'] as const;
export type Theme = (typeof THEMES)[number];

/** Percent of the usual size. */
export const SIZES = [80, 90, 100, 110, 125, 140, 160, 180, 210, 240] as const;
export const SPACINGS = [1.3, 1.4, 1.5, 1.6, 1.75, 1.9] as const;
export const MARGINS = ['Narrow', 'Normal', 'Wide'] as const;

export const FONTS = {
  serif: { name: 'Source Serif 4', family: '"Source Serif 4 Variable", ui-serif, Georgia, serif' },
  system: { name: 'Serif of this device', family: 'ui-serif, Georgia, "Noto Serif", serif' },
  sans: { name: 'Hanken Grotesk', family: 'var(--font-ui)' },
} as const;
export type Font = keyof typeof FONTS;

export interface ReaderSettings {
  theme: Theme;
  /** These three are places in the lists above. */
  size: number;
  spacing: number;
  margins: number;
  font: Font;
  move: 'pages' | 'scroll';
}

export const DEFAULTS: ReaderSettings = {
  theme: 'epigraph',
  size: SIZES.indexOf(100),
  spacing: SPACINGS.indexOf(1.5),
  margins: MARGINS.indexOf('Normal'),
  font: 'serif',
  move: 'pages',
};

const KEY = 'epigraph.reader';

/** Every device keeps its own, because a phone and a laptop want other sizes. */
export const readSettings = (): ReaderSettings => {
  let stored: Partial<ReaderSettings> = {};
  try {
    stored = JSON.parse(readItem(KEY) ?? '{}') as Partial<ReaderSettings>;
  } catch {
    // Written by another version.
  }
  const place = (value: unknown, list: readonly unknown[], fallback: number) =>
    typeof value === 'number' && list[value] !== undefined ? value : fallback;
  return {
    theme: THEMES.find((theme) => theme === stored.theme) ?? DEFAULTS.theme,
    size: place(stored.size, SIZES, DEFAULTS.size),
    spacing: place(stored.spacing, SPACINGS, DEFAULTS.spacing),
    margins: place(stored.margins, MARGINS, DEFAULTS.margins),
    font: stored.font && stored.font in FONTS ? stored.font : DEFAULTS.font,
    move: stored.move === 'scroll' ? 'scroll' : 'pages',
  };
};

export const useReaderSettings = () => {
  const [settings, setSettings] = useState(readSettings);
  const change = useCallback((next: Partial<ReaderSettings>) => {
    setSettings((now) => {
      const changed = { ...now, ...next };
      writeItem(KEY, JSON.stringify(changed));
      return changed;
    });
  }, []);
  return [settings, change] as const;
};
