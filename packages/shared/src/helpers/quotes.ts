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

/** What a character becomes: nothing, a space or lower case letters and digits. */
const foldChar = (char: string): string => {
  // Apostrophes and joiners vanish, so that "don't" equals "don’t" and a soft hyphen splits nothing.
  if (JOINERS.test(char) || APOSTROPHES.test(char)) return '';
  const plain = char.normalize('NFKD').replace(COMBINING, '').toLowerCase();
  return Array.from(plain, (part) => (WORD.test(part) ? (LETTERS[part] ?? part) : ' ')).join('');
};

/** A novel has millions of characters but few different ones. */
const foldedChars = new Map<string, string>();
const folded = (char: string): string => {
  let result = foldedChars.get(char);
  if (result === undefined) {
    result = foldChar(char);
    foldedChars.set(char, result);
  }
  return result;
};

const fold = (source: string): Folded => {
  let text = '';
  let afterSpace = true;
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const char of source) {
    const start = offset;
    offset += char.length;
    const out = folded(char);
    for (let i = 0; i < out.length; i++) {
      const isSpace = out[i] === ' ';
      if (isSpace && afterSpace) continue;
      afterSpace = isSpace;
      text += out[i];
      starts.push(start);
      ends.push(offset);
    }
  }
  return { text, starts, ends };
};

/** The comparable form of a text: lower case words separated by single spaces. */
export const normalizeText = (source: string): string => {
  let text = '';
  for (const char of source) text += folded(char);
  return text.replace(/ {2,}/g, ' ').trim();
};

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

const SENTENCE_END = /[.!?…]["”’')\]]*(?=\s|$)|\n/g;

/**
 * The sentences that a quote stands in, for places that show it on its own. Half a sentence says little there.
 * The quote itself when it is not in the text or when its sentences are longer than `max`.
 */
export const wholeSentences = (source: string, quote: string, max: number): string => {
  const match = findQuote(source, quote);
  if (!match) return quote;
  let start = 0;
  let end = source.length;
  for (const mark of source.matchAll(SENTENCE_END)) {
    const after = mark.index + mark[0].length;
    if (after <= match.start) start = after;
    else if (after >= match.end) {
      end = mark[0] === '\n' ? mark.index : after;
      break;
    }
  }
  const text = source.slice(start, end).trim();
  return text.length <= max ? text : match.text;
};
