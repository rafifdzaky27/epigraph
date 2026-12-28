import { normalizeText } from '@epigraph/shared';

/** True when `name` stands in `text` as whole words, in any spelling that counts as the same. */
export const holdsName = (text: string, name: string): boolean => {
  const words = normalizeText(name);
  return words === '' ? text.trim() === name.trim() : ` ${normalizeText(text)} `.includes(` ${words} `);
};

/** A name for one and for many. A book speaks of "the woodsmen" where a card is called "Woodsman". */
const formsOf = (name: string): string[] => {
  const word = normalizeText(name);
  if (word === '') return [name];
  if (/man$/.test(word)) return [word, word.replace(/man$/, 'men')];
  if (/men$/.test(word)) return [word, word.replace(/men$/, 'man')];
  if (/ies$/.test(word)) return [word, word.replace(/ies$/, 'y')];
  if (/[^aeiou]y$/.test(word)) return [word, word.replace(/y$/, 'ies')];
  return /s$/.test(word) ? [word, word.slice(0, -1), `${word}es`] : [word, `${word}s`, `${word}es`];
};

/** The same for a people, a kind of animal or a thing. Not for a person: "Rock" is not "rocks". */
export const holdsKind = (text: string, name: string): boolean =>
  formsOf(name).some((form) => holdsName(text, form));
