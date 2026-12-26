import type { DraftChapter } from '@epigraph/shared';
import { expect, it } from 'vitest';
import { changes, seriesChoice, toggleTick } from './draft';

const chapters: DraftChapter[] = [0, 1, 2, 3].map((ord) => ({
  id: `c${ord}`,
  ord,
  kind: 'chapter',
  number: ord + 1,
  title: null,
  titleHidden: true,
  part: null,
  partTitle: null,
  partTitleHidden: false,
  words: 100,
  included: true,
}));

const ids = (set: Set<string>) => [...set].sort();

it('ticks everything up to a later chapter and only one chapter in a gap or on untick', () => {
  const upToThird = toggleTick(chapters, new Set(), 'c2');
  expect(ids(upToThird)).toEqual(['c0', 'c1', 'c2']);
  const gap = toggleTick(chapters, upToThird, 'c1');
  expect(ids(gap)).toEqual(['c0', 'c2']);
  expect(ids(toggleTick(chapters, new Set(['c2']), 'c0'))).toEqual(['c0', 'c2']);
});

it('sends only what differs from the file', () => {
  expect(
    changes(chapters, {
      c0: { kind: 'prologue', number: null, included: true },
      c1: { kind: 'chapter', number: 2, included: true },
    }),
  ).toEqual([{ chapterId: 'c0', kind: 'prologue', number: null }]);
});

it('does not accept a series without a name or with a number that is none', () => {
  expect(seriesChoice({ choice: 'new', seriesId: null, name: ' ', number: '1' })).toBeNull();
  const numbered = (number: string) => seriesChoice({ choice: 'existing', seriesId: 's', name: '', number });
  for (const typed of ['', ' ', '-1', 'two', '1.234', '2.5.1']) expect(numbered(typed), typed).toBeNull();
  for (const [typed, number] of [
    ['2.5', 2.5],
    ['2,5', 2.5],
    ['0', 0],
    [' 3 ', 3],
    ['0.5', 0.5],
  ] as const) {
    expect(numbered(typed)).toMatchObject({ number });
  }
});
