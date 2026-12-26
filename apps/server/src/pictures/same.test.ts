import sharp from 'sharp';
import { expect, it } from 'vitest';
import { isAmong, paintingOf } from './same';

const scene = (sky: string, sun: string, hill: string) =>
  sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600">
      <rect width="400" height="600" fill="${sky}"/><circle cx="130" cy="170" r="90" fill="${sun}"/>
      <path d="M0 420 L170 300 L400 470 L400 600 L0 600 Z" fill="${hill}"/>
      <rect x="250" y="250" width="50" height="190" fill="#221100"/></svg>`),
  ).png();

it('knows a painting again with a frame or cut, and tells two paintings apart', async () => {
  const original = await scene('#4477bb', '#ffdd55', '#336633').toBuffer();
  const framed = await sharp(original)
    .extend({ top: 24, bottom: 24, left: 16, right: 16, background: '#ffffff' })
    .toBuffer();
  const cut = await sharp(original).extract({ left: 30, top: 20, width: 350, height: 530 }).jpeg().toBuffer();
  const other = await scene('#ffdd55', '#336633', '#4477bb').toBuffer();
  const [a, b, c, d] = await Promise.all([original, framed, cut, other].map(paintingOf));
  if (!a || !b || !c || !d) throw new Error('No painting');
  expect(await isAmong(a, [d, b])).toBe(true);
  expect(await isAmong(b, [c])).toBe(true);
  expect(await isAmong(d, [a, b, c])).toBe(false);
});
