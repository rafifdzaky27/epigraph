import { type AiSearch, type Card, type Id, normalizeText, type Relationship } from '@epigraph/shared';
import type { Passage } from '../../db/visible';

const MAX_CARDS = 8;
/** Cards that get a search of their own, so that a second name in the question is not drowned out. */
const CARDS_WITH_SEARCH = 4;

const STOP_WORDS = new Set(
  `a about after again all also am an and any anything are as at be because been before being between both but by
  can could did do does doing done down during each else ever every everything few for from had has have having he
  her here hers him his how i if in into is it its just know like many may me might more most much my no nor not
  now of off on once one only or other our out over own please really s same say says she should so some someone
  something such t tell than that the their them then there these they thing things this those through to too under
  until up us very was we were what when where whether which while who whom whose why will with would you your
  answer book chapter chapters explain happen happened happens happening hint mean means read reader reading so far
  story`.split(/\s+/),
);

/** Words that point back to the question before this one. */
const POINTS_BACK =
  /\b(he|him|his|she|her|hers|it|its|they|them|their|this|that|these|those|there|then|else|more|and|but|so)\b/i;

const wordsOf = (text: string): string[] => normalizeText(text).split(' ').filter(Boolean);
const contentWords = (text: string): string[] => wordsOf(text).filter((word) => !STOP_WORDS.has(word));
const namesOf = (card: Card): string[] => [card.name, ...card.aliases];
/** "Venns" and "Tessa’s" (normalized to "tessas") mean the name itself. */
const isForm = (word: string, name: string): boolean =>
  word === name || word === `${name}s` || word === `${name}es`;

const scoreName = (question: string[], name: string): number => {
  const parts = wordsOf(name);
  const whole =
    parts.length > 0 && question.some((_, at) => parts.every((p, i) => isForm(question[at + i] ?? '', p)));
  if (whole) return 10 + parts.length;
  return parts.filter(
    (part) => part.length > 2 && !STOP_WORDS.has(part) && question.some((w) => isForm(w, part)),
  ).length;
};

/**
 * The cards a question is about, best first. Cards that are linked as the same person follow, because the
 * chapters may tell more about the other name.
 */
export const matchCards = (question: string, cards: Card[], relationships: Relationship[]): Card[] => {
  const words = wordsOf(question);
  const matched = cards
    .map((card) => ({ card, score: Math.max(...namesOf(card).map((name) => scoreName(words, name))) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CARDS)
    .map(({ card }) => card);
  const ids = new Set(matched.map((card) => card.id));
  const twins = relationships
    .filter((link) => link.type === 'same_as')
    .flatMap(({ fromCardId, toCardId }) => [
      ...(ids.has(fromCardId) ? [toCardId] : []),
      ...(ids.has(toCardId) ? [fromCardId] : []),
    ]);
  return [...matched, ...cards.filter((card) => twins.includes(card.id) && !ids.has(card.id))];
};

/** True when the question can only be understood together with the one before it. */
export const isFollowUp = (question: string, matched: Card[]): boolean =>
  matched.length === 0 || POINTS_BACK.test(question);

export interface SearchQuery {
  text: string;
  weight: number;
}

/** The question in its own words with all names of its cards, the words of the AI, then one search per card. */
export const searchQueries = (
  question: string,
  matched: Card[],
  previous: string | null,
  terms: AiSearch | null = null,
): SearchQuery[] => {
  const searched = matched.slice(0, CARDS_WITH_SEARCH);
  const queries: SearchQuery[] = [
    {
      text: [
        ...contentWords(question),
        ...searched.flatMap((card) => namesOf(card).flatMap(contentWords)),
      ].join(' '),
      weight: 2,
    },
    { text: contentWords(terms?.words.join(' ') ?? '').join(' '), weight: 2 },
    ...searched.map((card) => ({ text: namesOf(card).flatMap(contentWords).join(' '), weight: 1 })),
    { text: previous === null ? '' : contentWords(previous).join(' '), weight: 1 },
  ];
  const seen = new Set<string>(['']);
  return queries
    .map(({ text, weight }) => ({ text: [...new Set(text.split(' ').filter(Boolean))].join(' '), weight }))
    .filter(({ text }) => !seen.has(text) && seen.add(text));
};

/** Merges result lists by rank, because the scores of different searches cannot be compared. */
export const findPassages = (
  queries: SearchQuery[],
  search: (query: string) => Passage[],
  maxLength: number,
): Map<Id, string[]> => {
  const ranked = new Map<string, { passage: Passage; score: number }>();
  for (const { text, weight } of queries) {
    search(text).forEach((passage, rank) => {
      const key = `${passage.chapterId}|${passage.text}`;
      const score = (ranked.get(key)?.score ?? 0) + weight / (10 + rank);
      ranked.set(key, { passage, score });
    });
  }
  const found = new Map<Id, string[]>();
  let length = 0;
  for (const { passage } of [...ranked.values()].sort((a, b) => b.score - a.score)) {
    if (length + passage.text.length > maxLength) continue;
    length += passage.text.length;
    found.set(passage.chapterId, [...(found.get(passage.chapterId) ?? []), passage.text]);
  }
  return found;
};
