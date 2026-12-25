import { expect, it } from 'vitest';
import { bookColours, contrast } from './palette';

it.each([
  ['dark', { background: '#121c2c', glow: '#264a5c', accent: '#f0be5a' }],
  ['white', { background: '#ffffff', glow: '#ffffff', accent: '#ffffff' }],
  ['black', { background: '#000000', glow: '#000000', accent: '#000000' }],
  ['loud', { background: '#8a1010', glow: '#ff0000', accent: '#0000ff' }],
])('keeps text readable for a %s picture', (_name, palette) => {
  const colours = bookColours(palette);
  const get = (name: string) => colours[name] as string;
  expect(contrast('#d0c6b9', get('--color-page'))).toBeGreaterThan(7);
  expect(contrast(get('--color-accent'), get('--color-page'))).toBeGreaterThanOrEqual(7);
  expect(contrast('#f5f0e8', get('--color-highlight'))).toBeGreaterThanOrEqual(4.5);
  expect(contrast('#ffffff', get('--color-glass-solid'))).toBeGreaterThan(7);
});
