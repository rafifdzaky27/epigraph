import type { Chapter } from '@epigraph/shared';
import { expect, it } from 'vitest';
import { chapterName } from './chapter-name';

const chapter = { id: 'c', bookId: 'one', kind: 'chapter', number: 12, ord: 13 } as Chapter;

it('says which book a chapter belongs to only when it is another one than on the screen', () => {
  const book = { title: 'Gull Rock', seriesNumber: 1 };
  expect(chapterName(chapter, 'one', book)).toBe('Chapter 12');
  expect(chapterName(chapter, 'two', book)).toBe('Book 1, Chapter 12');
  expect(chapterName(chapter, 'two', { ...book, seriesNumber: 2.5 })).toBe('Book 2.5, Chapter 12');
  expect(chapterName(chapter, 'two', { ...book, seriesNumber: 0 })).toBe('Book 0, Chapter 12');
  expect(chapterName(chapter, 'two', { ...book, seriesNumber: null })).toBe('Gull Rock, Chapter 12');
  // The device has not read the book yet.
  expect(chapterName(chapter, 'two', undefined)).toBe('Chapter 12');
});
