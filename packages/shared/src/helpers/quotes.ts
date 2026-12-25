/**
 * Finds a quote from the AI in the text of a chapter. Books and models disagree on quote marks, dashes,
 * ellipses, ligatures, soft hyphens and spaces, so all of these are levelled out before comparing. Letters
 * and digits must match in order.
 */

export interface QuoteMatch {
  /** Offsets in the original text, end exclusive. */
  start: number;
  end: number;
  /** The words as the book prints them. Store and show this, not the text from the AI. */
  text: string;
}

const LETTERS: Record<string, string> = {
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ı: 'i',
};
const JOINERS = /[\u00ad\u200b-\u200d\u2060\ufeff]/;
const APOSTROPHES = /['\u2018\u2019\u02bc\u2032`\u00b4]/;
const WORD = /[\p{L}\p{N}]/u;
const COMBINING = /\p{M}/gu;

interface Folded {
  text: string;
  /** For every character of `text`: where it starts and ends in the original. */
  starts: number[];
  ends: number[];
}

const fold = (source: string): Folded => {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const char of source) {
    const start = offset;
    offset += char.length;
    // Apostrophes and joiners vanish, so that "don't" equals "don’t" and a soft hyphen splits nothing.
    if (JOINERS.test(char) || APOSTROPHES.test(char)) continue;
    const plain = char.normalize('NFKD').replace(COMBINING, '').toLowerCase();
    if (plain === '') continue;
    for (const part of plain) {
      const out = WORD.test(part) ? (LETTERS[part] ?? part) : ' ';
      if (out === ' ' && (text === '' || text.endsWith(' '))) continue;
      for (const unit of out) {
        for (let i = 0; i < unit.length; i++) {
          text += unit[i];
          starts.push(start);
          ends.push(offset);
        }
      }
    }
  }
  return { text, starts, ends };
};

/** The comparable form of a text: lower case words separated by single spaces. */
export const normalizeText = (source: string): string => fold(source).text.trim();

/** Prepares a chapter once and then looks up many quotes in it. */
export const createQuoteFinder = (source: string): ((quote: string) => QuoteMatch | null) => {
  const folded = fold(source);
  const haystack = ` ${folded.text.trimEnd()} `;
  return (quote) => {
    const needle = normalizeText(quote);
    if (needle === '') return null;
    const at = haystack.indexOf(` ${needle} `);
    if (at < 0) return null;
    const start = folded.starts[at] as number;
    const end = folded.ends[at + needle.length - 1] as number;
    return { start, end, text: source.slice(start, end) };
  };
};

export const findQuote = (source: string, quote: string): QuoteMatch | null =>
  createQuoteFinder(source)(quote);
