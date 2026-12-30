import type { BookText, Card, Chapter, ChapterPages, ReadingPlace } from '@epigraph/shared';
import { expect, it } from 'vitest';
import { thisDevice } from '../../data';
import { beginOf } from './CardPanel';
import { layoutOf } from './layout';
import { placesOf } from './MarginPictures';
import { createLines, findNames, indexNames, newNameAt } from './names';
import { countPages, pageInChapter, placeOfPage, shareOf } from './pages';
import { DEFAULTS } from './settings';
import { startOf } from './start';

const chapterOf = (chapterId: string, ...texts: string[]): ChapterPages => ({
  chapterId,
  title: null,
  subtitles: [],
  part: null,
  pieces: texts.map((text) => ({ type: 'text', text })),
});
const cardOf = (id: string, name: string, aliases: string[] = []) =>
  ({ id, name, aliases, kind: 'character' }) as unknown as Card;

it('finds the longest name of a card, and leaves a name that two cards share alone', () => {
  const index = indexNames([
    cardOf('tessa', 'Tessa Venn'),
    cardOf('order', 'Order of the Lamp'),
    cardOf('one', 'Marsh', ['The Pilot']),
    cardOf('two', 'Marsh'),
  ]);
  const text = 'Tessa Venn met Marsh. The Order of the Lamp and Tessa’s boat waited; Tessaly did not.';
  const found = findNames(text, index).map(({ start, end, cardId }) => [text.slice(start, end), cardId]);
  expect(found[0]).toEqual(['Tessa Venn', 'tessa']);
  expect(found).toContainEqual(['Order of the Lamp', 'order']);
  expect(found.map(([name]) => name)).not.toContain('Marsh');
  expect(found.map(([name]) => name)).not.toContain('Tessaly');
});

it('draws the line under a name again only after about a page', () => {
  const hasLine = createLines();
  expect([hasLine('a', 0), hasLine('a', 400), hasLine('b', 410), hasLine('a', 950)]).toEqual([
    true,
    false,
    true,
    true,
  ]);
});

it('knows a new name by its capital inside a sentence, when no earlier chapter has the word', () => {
  const earlier = [chapterOf('1', 'They sailed past Harrow at dawn.')];
  const text = 'There stood Orlin’s boat. Nobody from Harrow came.';
  expect(newNameAt(text, text.indexOf('Orlin') + 2, earlier)).toMatchObject({ name: 'Orlin' });
  expect(newNameAt(text, text.indexOf('Harrow') + 2, earlier)).toBeNull();
  expect(newNameAt(text, text.indexOf('Nobody') + 2, earlier)).toBeNull();
  expect(newNameAt(text, text.indexOf('stood') + 2, earlier)).toBeNull();
});

const chapters = [chapterOf('1', 'a'.repeat(3000)), chapterOf('2', 'b'.repeat(6000))];
const layout = layoutOf({ width: 390, height: 660 }, DEFAULTS);

it('counts the pages that were laid out, and leads from every page number to that page and back', () => {
  const guessed = countPages(chapters, layout, {});
  expect(guessed.of('2')).toBeGreaterThan(guessed.of('1'));
  const pages = countPages(chapters, layout, { 1: [0, 900, 2100], 2: [0, 700, 1500, 4000, 6000] });
  expect(pages.total).toBe(8);
  for (let page = 1; page <= pages.total; page += 1) {
    const place = placeOfPage(chapters, pages, page);
    const chapter = chapters.find(({ chapterId }) => chapterId === place?.chapterId) as ChapterPages;
    const back = pages.before(chapter.chapterId) + pageInChapter(chapter, pages, place?.offset ?? -1);
    expect(back).toBe(page);
  }
  expect(pageInChapter(chapters[0] as ChapterPages, pages, 899)).toBe(1);
  expect(shareOf(chapters, { chapterId: '2', offset: 1500 })).toBe(0.5);
});

it('puts two pages side by side only where both have room', () => {
  expect(layoutOf({ width: 1194, height: 720 }, DEFAULTS).across).toBe(2);
  expect(layoutOf({ width: 834, height: 1080 }, DEFAULTS).across).toBe(1);
  expect(layoutOf({ width: 1194, height: 720 }, { ...DEFAULTS, move: 'scroll' }).across).toBe(1);
});

const rows = ['1', '2', '3'].map(
  (id, ord) =>
    ({ id, ord, read: ord === 0, readAt: ord === 0 ? '2026-01-05T10:00:00.000Z' : null }) as Chapter,
);
const text = { chapters: rows.map(({ id }) => chapterOf(id, 'Some words.')) } as BookText;
const local = (chapterId: string, share: number, at: string) => ({ chapterId, offset: 4, share, at });
const other = (chapterId: string, share: number, at: string): ReadingPlace => ({
  ...local(chapterId, share, at),
  id: 'p',
  bookId: 'b',
  deviceId: 'another',
  deviceName: 'iPad',
});
const from = (given: Partial<Parameters<typeof startOf>[0]>) =>
  startOf({ text, chapters: rows, asked: null, local: null, place: null, ...given });

it('opens at the first unread chapter, at a chapter that was asked for, or at the last place', () => {
  expect(from({})?.goal).toEqual({ chapterId: '2', offset: 0 });
  expect(from({ asked: '3', local: local('1', 0.1, '2026-01-06') })?.goal.chapterId).toBe('3');
  expect(from({ local: local('2', 0.5, '2026-01-06') })?.goal).toEqual({ chapterId: '2', offset: 4 });
  expect(from({ place: other('3', 0.9, '2026-01-06') })?.goal.chapterId).toBe('3');
});

it('asks about another device only when that one is newer and further', () => {
  const mine = local('2', 0.4, '2026-01-06T10:00:00.000Z');
  const place = other('3', 0.9, '2026-01-06T11:00:00.000Z');
  expect(from({ local: mine, place })).toMatchObject({ goal: { chapterId: '2' }, further: place });
  expect(from({ local: mine, place: { ...place, at: '2026-01-06T09:00:00.000Z' } })?.further).toBeNull();
  expect(from({ local: mine, place: { ...place, share: 0.2 } })?.further).toBeNull();
  expect(from({ local: mine, place: { ...place, deviceId: thisDevice().id } })?.further).toBeNull();
});

it('leaves a place that later ticks have passed, but not one of a second reading', () => {
  const ticked = rows.map((row) =>
    row.id === '2' ? { ...row, read: true, readAt: '2026-01-08T10:00:00.000Z' } : row,
  );
  const stopped = local('1', 0.1, '2026-01-07T10:00:00.000Z');
  expect(from({ chapters: ticked, local: stopped })?.goal.chapterId).toBe('3');
  const again = local('1', 0.1, '2026-01-09T10:00:00.000Z');
  expect(from({ chapters: ticked, local: again })?.goal.chapterId).toBe('1');
});

it('puts a picture at the words that the part of the recap before it tells of', () => {
  const chapter = chapterOf('1', 'The boat left.', 'At night the lamp went out.', 'Nobody slept.');
  const quote = 'the lamp went out';
  const places = placesOf(chapter, [
    { type: 'text', id: 't1', sources: [{ chapterId: '1', quote }] },
    { type: 'picture', id: 'p1' },
    { type: 'text', id: 't2', sources: [{ chapterId: '1', quote: 'not in the book' }] },
    { type: 'picture', id: 'p2' },
  ]);
  const whole = 'The boat left.At night the lamp went out.Nobody slept.';
  expect(places.get('p1')).toBe(whole.indexOf(quote));
  // Three of the four blocks lie before it.
  expect(places.get('p2')).toBe(Math.round(whole.length * 0.75));
});

it('shows the first two sentences of a card', () => {
  expect(beginOf('He keeps the lamp. Dr. Venn is his aunt! He hates boats.')).toBe(
    'He keeps the lamp. Dr. Venn is his aunt!',
  );
  expect(beginOf('He keeps the lamp.')).toBe('He keeps the lamp.');
});
