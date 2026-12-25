import { type AiDiagram, type AiQuote, type AiRecap, normalizeText } from '@epigraph/shared';
import type { Evidence } from './evidence';
import { fitDiagram, recapItems, rewritableText } from './items';
import { capitalWords, createKnownWords } from './names';

/** Removes cards and mysteries that have nothing left to show. A summary needs a new fact to stand on. */
export const tidy = (recap: AiRecap): AiRecap => ({
  ...recap,
  cards: recap.cards
    .filter((card) => card.facts.length > 0 || card.aliases.length > 0)
    .map((card) => (card.facts.length > 0 ? card : { ...card, summary: '' })),
  mysteries: recap.mysteries.filter((mystery) => mystery.clues.length > 0),
});

const isEmpty = (item: object): boolean =>
  'text' in item && typeof item.text === 'string' && item.text.trim() === '';

/** Keeps only what has a quote that really stands in a ticked chapter, in the words of the book. */
export const checkQuotes = (recap: AiRecap, evidence: Evidence): AiRecap => {
  const proven = <T extends { quotes: AiQuote[] }>(items: T[]): T[] =>
    items.flatMap((item) => {
      if (isEmpty(item)) return [];
      const quotes = item.quotes.map(evidence.checked).filter((quote) => quote !== null);
      return quotes.length > 0 ? [{ ...item, quotes }] : [];
    });
  const provenHere = <T extends { quote: string }>(items: T[]): T[] =>
    items.flatMap((item) => {
      if (isEmpty(item)) return [];
      const quote = evidence.here(item.quote);
      return quote === null ? [] : [{ ...item, quote }];
    });
  const diagram = (whole: AiDiagram): AiDiagram => {
    const input = fitDiagram(whole);
    switch (input.type) {
      case 'family_tree':
        return { ...input, links: proven(input.links) };
      case 'places':
        return { ...input, links: proven(input.links) };
      case 'positions':
        return { ...input, items: proven(input.items), moves: proven(input.moves) };
      case 'timeline':
        return { ...input, events: proven(input.events) };
    }
  };
  return tidy({
    ...recap,
    points: proven(recap.points).map((point) =>
      point.visual?.type === 'diagram'
        ? { ...point, visual: { ...point.visual, diagram: diagram(point.visual.diagram) } }
        : point,
    ),
    explained: proven(recap.explained),
    missed: proven(recap.missed),
    scenes: proven(recap.scenes),
    cards: recap.cards.map((card) => ({
      ...card,
      aliases: provenHere(card.aliases).filter(({ name, quote }) =>
        ` ${normalizeText(quote)} `.includes(` ${normalizeText(name)} `),
      ),
      facts: provenHere(card.facts),
    })),
    relationships: provenHere(recap.relationships),
    mysteries: recap.mysteries.map((mystery) => ({ ...mystery, clues: provenHere(mystery.clues) })),
    proposedAnswers: proven(recap.proposedAnswers),
  });
};

const ALWAYS_KNOWN = 'i chapter part prelude prologue interlude epilogue';
/** Openings of a description. The text does not need to print them. */
const DESCRIBING = new Set(
  'a an the unnamed unknown nameless unidentified young old dead first second third former late'.split(' '),
);

/** Names that belong to a diagram itself. They are labels, not sentences. */
const nodeLabels = (diagram: AiDiagram): string[] => {
  switch (diagram.type) {
    case 'family_tree':
      return diagram.people.map((person) => person.label);
    case 'positions':
      return diagram.items.map((item) => item.label);
    case 'places':
      return diagram.places.map((place) => place.label);
    case 'timeline':
      return [];
  }
};

/** True for "The Keeper Returns". Its capitals say nothing about names. */
const isTitleCase = (title: string): boolean => {
  const long = title.split(/[\s-]+/).filter((word) => word.length >= 4);
  return long.length > 1 && long.every((word) => /^\p{Lu}/u.test(word));
};

/**
 * Finds names that the AI was never told. A name in the output that does not occur in the prompt can only
 * come from what the model remembers about the book. This check does not depend on the judgement of an AI.
 * `known` is the text the writer was given. Returns the keys of the statements with such a name.
 */
export const itemsWithUnknownNames = (recap: AiRecap, known: string): Set<string> => {
  const { add, has: isKnown } = createKnownWords([known, ALWAYS_KNOWN]);
  /** The parts of a name that only the AI knows. */
  const strangeParts = (name: string): string[] => {
    const parts = name.split(/[\s-]+/).filter((part) => normalizeText(part) !== '');
    const strange = parts.filter((part) => !isKnown(part));
    const [first = '', ...rest] = parts;
    const capital = (part: string) => /^\p{Lu}/u.test(part);
    // A first word always has a capital. It is a name when the rest is one too, or when nothing is known.
    const isName =
      strange.some((part) => part !== first && capital(part)) ||
      strange.length === parts.length ||
      (strange.length > 0 && rest.every(capital) && !DESCRIBING.has(normalizeText(first)));
    return isName ? strange : [];
  };

  const flagged = new Set<string>();
  const strangers = new Set<string>();
  const flag = (key: string, names: string[]) => {
    if (names.length === 0) return;
    flagged.add(key);
    for (const name of names) strangers.add(normalizeText(name));
  };

  recap.cards.forEach((card, i) => {
    const strange = strangeParts(card.name);
    flag(`cards.${i}`, strange);
    if (strange.length === 0) add(card.name);
  });
  recap.points.forEach(({ visual }, i) => {
    if (visual?.type !== 'diagram') return;
    flag(`points.${i}.visual`, nodeLabels(visual.diagram).flatMap(strangeParts));
  });

  const statements = recapItems(recap)
    .filter(({ key }) => !/^cards\.\d+$/.test(key))
    .map(({ key, text }) => ({ key, words: capitalWords(rewritableText(recap, key) ?? text) }));
  const titles = (['points', 'explained', 'scenes'] as const).flatMap((list) =>
    recap[list].map(({ title }, i) => ({ key: `${list}.${i}`, title })),
  );
  titles.forEach(({ key, title }) => {
    const titleWords = capitalWords(title);
    const opens = isTitleCase(title);
    statements.push({
      key,
      words: titleWords.map((item) => ({ ...item, opens: item.opens || opens })),
    });
  });
  for (const { key, words: capitals } of statements) {
    flag(
      key,
      capitals.filter(({ word, opens }) => !opens && !isKnown(word)).map(({ word }) => word),
    );
  }
  // A capital at the start of a sentence proves nothing, except for a name that was found somewhere else.
  for (const { key, words: capitals } of statements) {
    if (capitals.some(({ word }) => strangers.has(normalizeText(word)))) flagged.add(key);
  }
  return flagged;
};
