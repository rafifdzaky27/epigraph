import type { Card } from '@epigraph/shared';
import { fixtureCardId, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it } from 'vitest';
import { rowsFrom } from './fixture';
import { matchedAlias, searchCards } from './search';

const sample = rowsFrom(tinyNovelRows({ read: [0, 1, 2] })).card.get(fixtureCardId('Tessa Venn')) as Card;
const card = (name: string, aliases: string[], summary: string): Card => ({
  ...sample,
  name,
  aliases,
  summary,
  facts: [],
});
const cards = [
  card('Marlow Dren', ['The Lampman'], 'A keeper of the old light.'),
  card('Orsana', [], 'The harbour master. She trusts Marlow.'),
  card('Pella Dren', ['Sparrow'], 'A rope maker and sister of the keeper.'),
];
const names = (search: string) => searchCards(cards, search).map(({ name }) => name);

describe('the search for cards', () => {
  it('takes the words in any order and puts names before summaries', () => {
    expect(names('dren marlow')[0]).toBe('Marlow Dren');
    expect(names('marlow')).toEqual(['Marlow Dren', 'Orsana']);
    expect(names('keeper')).toEqual(['Marlow Dren', 'Pella Dren']);
  });

  it('forgives one letter in a longer word, but not in a short one', () => {
    for (const typed of ['Marlw', 'Marlov', 'Marrlow', 'Malrow']) {
      expect(names(typed)[0], typed).toBe('Marlow Dren');
    }
    expect(names('Malloww')).toEqual([]);
    expect(names('Drin')).toEqual([]);
  });

  it('finds the first name when the family name is not on the card', () => {
    expect(names('Orsana Vell')).toEqual(['Orsana']);
    // The other card has both words, but it is about somebody else.
    expect(names('Marlow Harbour')).toEqual(['Marlow Dren', 'Orsana']);
    expect(names('zzzz')).toEqual([]);
  });

  it('tells which other name matched', () => {
    const [marlow] = cards as [Card];
    expect(names('the lampman')).toEqual(['Marlow Dren']);
    expect(matchedAlias(marlow, 'lampman')).toBe('The Lampman');
    expect(matchedAlias(marlow, 'marlow')).toBeNull();
    expect(matchedAlias(marlow, 'keeper')).toBeNull();
    expect(matchedAlias(marlow, '')).toBeNull();
  });
});
