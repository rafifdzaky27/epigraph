import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { storeTinyNovel } from '../db/visible-fixture';
import { temporaryFolder } from '../epub/test-epub';
import { createTestServices } from '../testing/index';
import { createNamedTest, createRanking } from './named';

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

const namedTest = (name: string, aliases: string[] = []) => {
  const { db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds());
  const isNamed = createNamedTest(db, ownerId, fixtureIds.book, { name, aliases });
  return (title: string | null, page = 'https://example.org/art/1') => isNamed({ title, page });
};

it('finds a name in the title or the address, also a long part of it', () => {
  const isNamed = namedTest('Odile Venn', ['The Harbour Master']);
  expect(isNamed('ODILE VENN, a study')).toBe(true);
  expect(isNamed('Odile at the window')).toBe(true);
  expect(isNamed(null, 'https://example.org/art/odile_venn-123')).toBe(true);
  expect(isNamed('A woman with a horn')).toBe(false);
  expect(isNamed(null, 'https://example.org/%E0%A4%A')).toBe(false);
});

it('does not take a family name for the person', () => {
  const isNamed = namedTest('Jory Marten');
  expect(isNamed('Jory Marten in his boat')).toBe(true);
  // Another card has this word in its name.
  expect(isNamed('Marten Venn builds a boat')).toBe(false);
});

it('believes a name that is an ordinary word only beside the book', () => {
  const isNamed = namedTest('Lamp');
  expect(isNamed('A lamp on a table')).toBe(false);
  expect(isNamed('Lamp from Harrow Quay')).toBe(true);
});

it('leaves out results about something else and puts the closest first', () => {
  const { db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds());
  const rank = createRanking(db, ownerId, fixtureIds.book, ['Tessa climbs the lighthouse fan art']);
  const hit = (title: string | null) => ({ title, page: 'https://example.org/art/1' });
  const titles = (...given: (string | null)[]) => rank(given.map(hit)).map(({ title }) => title);
  expect(
    titles('Ten recipes for fish', null, 'Odile Venn', 'Tessa Venn climbing a lighthouse', 'Tessa Venn'),
  ).toEqual(['Tessa Venn climbing a lighthouse', 'Tessa Venn', 'Odile Venn']);
  // Better these than none.
  expect(titles('Ten recipes for fish', 'A lighthouse')).toEqual(['A lighthouse', 'Ten recipes for fish']);
});
