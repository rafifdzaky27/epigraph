import { type Card, normalizeText } from '@epigraph/shared';

/** Only words this long may differ in a letter. Shorter ones would match half of the book. */
const FORGIVING_LENGTH = 5;
const FILLERS = new Set(['a', 'an', 'and', 'in', 'of', 'the']);

const IN_NAME = 0;
const IN_ALIAS = 10;
const IN_SUMMARY = 20;
const MISSING = 30;
/** Whoever types a first name means that person, not a relative with the same family name. */
const FIRST_NAME = -15;

const wordsOf = (text: string): string[] => normalizeText(text).split(' ').filter(Boolean);

const queryOf = (search: string): string[] => {
  const words = wordsOf(search);
  const telling = words.filter((word) => !FILLERS.has(word));
  return telling.length > 0 ? telling : words;
};

/** One letter is wrong, missing, too many, or two neighbours are swapped. */
const isNear = (a: string, b: string): boolean => {
  if (Math.max(a.length, b.length) < FORGIVING_LENGTH) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  return (
    a.slice(at + 1) === b.slice(at + 1) ||
    a.slice(at + 1) === b.slice(at) ||
    a.slice(at) === b.slice(at + 1) ||
    (a[at] === b[at + 1] && a[at + 1] === b[at] && a.slice(at + 2) === b.slice(at + 2))
  );
};

/** How well a word fits one of the others. 0 is the same word, null is no match. */
const fitOf = (word: string, others: readonly string[]): number | null => {
  if (others.includes(word)) return 0;
  if (others.some((other) => other.startsWith(word))) return 1;
  if (word.length >= 3 && others.some((other) => other.includes(word))) return 2;
  return others.some((other) => isNear(word, other)) ? 3 : null;
};

const costOf = (card: Card, query: readonly string[]): number | null => {
  const name = wordsOf(card.name);
  const aliases = card.aliases.flatMap(wordsOf);
  const summary = wordsOf(card.summary);
  let isNamed = false;
  let isComplete = true;
  const [first = ''] = queryOf(card.name);
  let cost = query.includes(first) ? FIRST_NAME : 0;
  for (const word of query) {
    const inName = fitOf(word, name);
    const inAlias = inName === null ? fitOf(word, aliases) : null;
    if (inName !== null) cost += IN_NAME + inName;
    else if (inAlias !== null) cost += IN_ALIAS + inAlias;
    if (inName !== null || inAlias !== null) {
      isNamed ||= word.length >= 3;
      continue;
    }
    // A part inside of a word says something in a name, but not in a sentence.
    const inSummary = word.length >= 3 ? fitOf(word, summary) : null;
    const isFound = inSummary !== null && inSummary !== 2;
    cost += isFound ? IN_SUMMARY + inSummary : MISSING;
    isComplete &&= isFound;
  }
  // The family name of a card is often not known, so a full name also finds the card of the first name.
  return isComplete || isNamed ? cost : null;
};

/** Cards that hold the words of the search, in any order. The best matches come first. */
export const searchCards = (cards: readonly Card[], search: string): Card[] => {
  const query = queryOf(search);
  return cards
    .flatMap((card) => {
      const cost = costOf(card, query);
      return cost === null ? [] : [{ card, cost }];
    })
    .sort(
      (a, b) =>
        a.cost - b.cost ||
        b.card.facts.length - a.card.facts.length ||
        a.card.name.localeCompare(b.card.name),
    )
    .map(({ card }) => card);
};

/** The other name that made a search find the card. Null when its name or its summary did. */
export const matchedAlias = (card: Card, search: string): string | null => {
  const name = wordsOf(card.name);
  const query = queryOf(search).filter((word) => fitOf(word, name) === null);
  const cost = (alias: string) => {
    const words = wordsOf(alias);
    return query.reduce((sum, word) => sum + (fitOf(word, words) ?? MISSING), 0);
  };
  const [best] = card.aliases
    .map((alias) => ({ alias, cost: cost(alias) }))
    .filter((entry) => entry.cost < query.length * MISSING)
    .sort((a, b) => a.cost - b.cost);
  return best?.alias ?? null;
};
