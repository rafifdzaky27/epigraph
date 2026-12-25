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
