import { normalizeText } from '@epigraph/shared';

/** True when `name` stands in `text` as whole words, in any spelling that counts as the same. */
export const holdsName = (text: string, name: string): boolean => {
  const words = normalizeText(name);
  return words === '' ? text.trim() === name.trim() : ` ${normalizeText(text)} `.includes(` ${words} `);
};
