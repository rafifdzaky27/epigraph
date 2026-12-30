import { expect, it } from 'vitest';
import { apply, foldOf } from './fold';

const phone = { width: 400, height: 800, spine: 0 };
const spread = { width: 1000, height: 800, spine: 500 };
const near = ({ x, y }: { x: number; y: number }) => ({
  x: Math.round(x * 100) / 100,
  y: Math.round(y * 100) / 100,
});

it('covers the whole page while the sheet lies flat, and nothing once it is turned', () => {
  expect(foldOf(phone, 400).x).toBe(400);
  expect(foldOf(phone, 400).flat).toHaveLength(4);
  const turned = foldOf(phone, -400);
  expect(turned.x).toBe(0);
  expect(Math.max(...turned.flat.map(({ x }) => x))).toBe(0);
});

it('lays the back of a turned sheet exactly on the page at the left', () => {
  const { matrix, back } = foldOf(spread, 0);
  for (const point of [
    { x: 0, y: 0 },
    { x: 500, y: 800 },
  ])
    expect(near(apply(matrix, point))).toEqual(point);
  expect(Math.min(...back.map(({ x }) => x))).toBe(0);
  expect(Math.max(...back.map(({ x }) => x))).toBe(500);
});

it('brings the free edge of the sheet to where the finger is', () => {
  // On the turned sheet the free edge is at the far left.
  expect(near(apply(foldOf(phone, 100).matrix, { x: -400, y: 400 }))).toEqual({ x: 100, y: 400 });
  expect(near(apply(foldOf(spread, 700).matrix, { x: 0, y: 400 }))).toEqual({ x: 700, y: 400 });
});

it('keeps the points on a leaning fold in place, and the sheet bound at its spine', () => {
  const fold = foldOf(phone, 100, 0.2);
  const onFold = { x: 250 - Math.tan(fold.angle) * -400, y: 0 };
  expect(near(apply(fold.matrix, { x: -onFold.x, y: 0 }))).toEqual(near(onFold));
  const leaning = foldOf(phone, -380, 5);
  expect(Math.min(...leaning.flat.map(({ x }) => x))).toBe(0);
  expect(leaning.flat.filter(({ x }) => x < 0.01).length).toBeGreaterThanOrEqual(2);
});
