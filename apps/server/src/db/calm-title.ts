const SMALL = new Set(
  'a an and as at but by for from in into nor of on or over the to up which with'.split(' '),
);

/**
 * Titles that a book sets in capitals, such as "THE GALLERY OF MAPS", shout in a list. They become "The Gallery
 * of Maps". Any other title stays as it is.
 */
export const calmTitle = (title: string | null): string | null => {
  if (!title || title.length < 4 || title !== title.toUpperCase() || title === title.toLowerCase())
    return title;
  const words = title.toLowerCase().split(' ');
  return words
    .map((word, index) =>
      index > 0 && index < words.length - 1 && SMALL.has(word)
        ? word
        : word.replace(
            /(^|[-–—“"(])(\p{L})/gu,
            (_, before: string, letter: string) => before + letter.toUpperCase(),
          ),
    )
    .join(' ');
};
