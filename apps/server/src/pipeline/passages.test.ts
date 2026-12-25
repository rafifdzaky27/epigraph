import { describe, expect, it } from 'vitest';
import type { VisibleChapter } from '../db/visible';
import { frequentWords, termPassages, tiePassages } from './passages';

const chapter = (id: string, text: string) => ({ id, text }) as VisibleChapter;
const card = (id: string, name: string) => ({ id, name, aliases: [], kind: 'character' as const });

describe('passages for the review', () => {
  it('finds sentences that name people and a tie', () => {
    const chapters = [
      chapter('one', 'Odile Venn nodded to her brother Pim. The rain fell.\n\nPim walked away.'),
      chapter('two', '“Odile is the captain,” said Pim.'),
    ];
    expect(tiePassages(chapters, [card('a', 'Odile Venn'), card('b', 'Pim')])).toEqual([
      { chapterId: 'one', text: 'Odile Venn nodded to her brother Pim.' },
      { chapterId: 'two', text: '“Odile is the captain,” said Pim.' },
    ]);
  });

  it('lists words that come back in several chapters and have no card', () => {
    const text = 'glowmoss glowmoss glowmoss lantern lantern lantern';
    const chapters = ['one', 'two', 'three'].map((id) => chapter(id, text));
    expect(frequentWords(chapters, [card('a', 'Lantern')])).toEqual(['glowmoss']);
  });

  it('shows where a word is used, also in the plural', () => {
    const chapters = [
      chapter('one', 'No plant.\n\nThe glowmosses shone.'),
      chapter('two', 'Glowmoss is food.'),
    ];
    expect(termPassages(chapters, 'glowmoss').map(({ text }) => text)).toEqual([
      'The glowmosses shone.',
      'Glowmoss is food.',
    ]);
  });
});
