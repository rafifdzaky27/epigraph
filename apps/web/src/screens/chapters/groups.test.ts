import { expect, it } from 'vitest';
import { type Grouped, groupChapters, groupRange } from './groups';

const chapter = (ord: number, patch: Partial<Grouped> = {}): Grouped => ({
  id: `c${ord}`,
  ord,
  kind: 'chapter',
  number: ord,
  part: 1,
  read: false,
  ...patch,
});

it('keeps a part together around an interlude and never says where the last part ends', () => {
  const groups = groupChapters([
    chapter(0, { kind: 'prologue', number: null, part: null }),
    chapter(1, { read: true }),
    chapter(2, { kind: 'interlude', number: 1 }),
    chapter(3, { read: true }),
    chapter(4, { part: 2 }),
    chapter(5, { part: 2 }),
  ]);
  expect(groups.map((group) => group.key)).toEqual(['c0', 'part-1', 'interludes-1', 'part-2']);
  const [, first, , last] = groups;
  expect(first && groupRange(first, { current: true, last: false })).toBe('Chapters 1 to 3, all read');
  expect(last && groupRange(last, { current: false, last: true })).toBeUndefined();
  expect(last && groupRange(last, { current: true, last: true })).toBe('From Chapter 4');
});

it('keeps the novels of one file apart when each counts its parts from one', () => {
  const of = (ord: number, part: number, number: number) => chapter(ord, { part, number });
  const keys = (...chapters: Grouped[]) => groupChapters(chapters).map((group) => group.key);
  expect(keys(of(0, 1, 1), of(1, 2, 2), of(2, 1, 1), of(3, 2, 2))).toEqual([
    'part-1',
    'part-2',
    'part-2-1',
    'part-2-2',
  ]);
  // Both novels have one part only.
  expect(keys(of(0, 1, 1), of(1, 1, 2), of(2, 1, 1))).toEqual(['part-1', 'part-2-1']);
  // Chapters that count from one in every part are no new novel.
  expect(keys(of(0, 1, 1), of(1, 1, 2), of(2, 2, 1), of(3, 3, 1))).toEqual(['part-1', 'part-2', 'part-3']);
});
