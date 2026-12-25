import { type Card, type Id, normalizeText } from '@epigraph/shared';

/** With what follows an apostrophe, so that a name such as "O’Neill" stays one word. */
const CAPITALIZED = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{M}\p{N}]*(?:['’ʼ][\p{L}\p{M}\p{N}]+)*/gu;
/** Where a capital letter says nothing: at the start of a text, a sentence, a quotation or a line. */
const SENTENCE_START = /(?:^|[.!?:;…]["”’')\]]*\s+|["“‘([\n—–]\s*)$/u;

export interface CapitalWord {
  /** Without a possessive ending. */
  word: string;
  /** True at the start of a sentence, where every word has a capital. */
  opens: boolean;
}

export const capitalWords = (text: string): CapitalWord[] =>
  [...text.matchAll(CAPITALIZED)].map((match) => ({
    word: match[0].replace(/['’ʼ]s?$/u, ''),
    opens: SENTENCE_START.test(text.slice(0, match.index)),
  }));

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** Finds a name as whole words, also with another apostrophe or hyphen and in its possessive form. */
const pattern = (name: string, flags: 'u' | 'iu'): RegExp => {
  const body = name
    .trim()
    .split(/[\s-]+/)
    .map((part) => escaped(part).replace(/['’ʼ]/g, "['’ʼ]"))
    .join('[\\s-]+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags);
};

export interface NamedText {
  id: Id;
  text: string;
}

export interface KnownName {
  name: string;
  /** The chapter that a card began in, for a name that no chapter prints. */
  from: Id | null;
}

export const namesOfCards = (cards: readonly Card[]): KnownName[] =>
  cards.flatMap((card) =>
    [card.name, ...card.aliases].map((name) => ({ name, from: card.facts[0]?.chapterId ?? null })),
  );

/** Endings that change a word but not what it names: "Masked" for "a mask", "Lanterns" for "lantern". */
const ENDINGS = ['s', 'es', 'd', 'ed', 'n', 'en', 'r', 'er', 'ers', 'ly', 'ing'];
/** Shorter stems are the beginning of too many names. */
const MIN_STEM = 4;

/** Tells whether a word, in this or a slightly different form, occurs in one of the texts. */
export const createKnownWords = (texts: readonly string[]) => {
  const words = new Set<string>();
  const add = (text: string): void => {
    for (const word of normalizeText(text).split(' ')) words.add(word);
  };
  texts.forEach(add);
  const has = (word: string): boolean => {
    const folded = normalizeText(word);
    if (folded === '' || words.has(folded)) return true;
    if (folded.length >= MIN_STEM && ENDINGS.some((ending) => words.has(folded + ending))) return true;
    return ENDINGS.some(
      (ending) =>
        folded.endsWith(ending) &&
        folded.length - ending.length >= MIN_STEM &&
        words.has(folded.slice(0, -ending.length)),
    );
  };
  return { add, has };
};

/**
 * Finds the chapters that a text needs although it does not quote them: the ones that first print a name in
 * it. A name can be a spoiler of its own, so the text must disappear together with that chapter. `chapters`
 * are the ticked ones in reading order, and `names` are those of the known cards.
 */
export const createNameSources = (
  chapters: readonly NamedText[],
  names: readonly KnownName[],
): ((text: string, quoted: Iterable<Id>) => Id[]) => {
  const known = names
    .filter(({ name }) => normalizeText(name) !== '')
    .sort((a, b) => b.name.length - a.name.length)
    .map((entry) => ({ ...entry, inText: pattern(entry.name, 'iu') }));
  const parts = new Set(known.flatMap(({ name }) => capitalWords(name).map(({ word }) => word)));
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));

  const searches = new Map<string, { prints: (id: Id) => boolean; first: () => Id | null }>();
  const searchFor = (name: string) => {
    const ready = searches.get(name);
    if (ready) return ready;
    const [exact, loose] = [pattern(name, 'u'), pattern(name, 'iu')];
    // "Will" is not "will". Only a name that is never printed like this may differ in its capitals.
    let form: RegExp | undefined;
    const chosen = () => {
      form ??= chapters.some(({ text }) => exact.test(text)) ? exact : loose;
      return form;
    };
    let first: Id | null | undefined;
    const search = {
      prints: (id: Id) => {
        const text = byId.get(id)?.text ?? '';
        return exact.test(text) || (loose.test(text) && chosen() === loose);
      },
      first: () => {
        if (first === undefined) first = chapters.find(({ text }) => chosen().test(text))?.id ?? null;
        return first;
      },
    };
    searches.set(name, search);
    return search;
  };

  return (text, quoted) => {
    const needed = new Set(quoted);
    const before = new Set(needed);
    const found = [
      ...known.filter(({ inText }) => inText.test(text)),
      ...capitalWords(text)
        .filter(({ word, opens }) => !opens || parts.has(word))
        .map(({ word }) => ({ name: word, from: null })),
    ];
    for (const { name, from } of found) {
      const { prints, first } = searchFor(name);
      if ([...needed].some(prints)) continue;
      const id = first() ?? from;
      if (id !== null) needed.add(id);
    }
    return [...needed].filter((id) => !before.has(id));
  };
};
