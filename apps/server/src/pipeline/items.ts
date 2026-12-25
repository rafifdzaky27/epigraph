import type { AiDiagram, AiQuote, AiRecap, AiVisual, Diagram } from '@epigraph/shared';
import type { AuditItem } from './audit';
import { clip, tieText } from './text';

/**
 * Every statement of a recap gets a key such as "points.0" or "cards.2.facts.1". The audit answers with
 * these keys, and flagged statements are rewritten or removed by them.
 */

/** What a diagram says, as short statements. */
export const diagramTexts = (diagram: AiDiagram | Diagram): string[] => {
  const labels = (nodes: { id: string; label: string }[]) =>
    new Map(nodes.map(({ id, label }) => [id, label]));
  const statements = (): string[] => {
    switch (diagram.type) {
      case 'family_tree': {
        const name = labels(diagram.people);
        return [
          ...diagram.people.map(({ label, note }) => (note ? `${label}: ${note}` : label)),
          ...diagram.links.map(
            ({ kind, from, to, label }) =>
              `${name.get(from)} is ${kind} of ${name.get(to)}${label ? `, ${label}` : ''}`,
          ),
        ];
      }
      case 'positions': {
        const name = labels(diagram.items);
        return [
          ...(diagram.topLabel ? [`Top edge: ${diagram.topLabel}`] : []),
          ...diagram.items.map(({ label, col, row }) => `${label}: column ${col}, row ${row}`),
          ...diagram.moves.map(
            ({ from, to, label }) => `${name.get(from)} moves to ${name.get(to)}${label ? `, ${label}` : ''}`,
          ),
        ];
      }
      case 'timeline':
        return diagram.events.map(({ label, when }) => (when ? `${when}: ${label}` : label));
      case 'places': {
        const name = labels(diagram.places);
        return diagram.links.map(({ from, direction, to, distance }) =>
          [name.get(from), direction?.replace('_', ' ') ?? 'connected to', name.get(to), distance]
            .filter(Boolean)
            .join(', '),
        );
      }
    }
  };
  return [...statements(), ...diagram.unknown.map((open) => `Left open: ${open}`)];
};

export const diagramQuotes = (diagram: AiDiagram): AiQuote[] => {
  switch (diagram.type) {
    case 'family_tree':
    case 'places':
      return diagram.links.flatMap((link) => link.quotes);
    case 'positions':
      return [...diagram.items, ...diagram.moves].flatMap((item) => item.quotes);
    case 'timeline':
      return diagram.events.flatMap((event) => event.quotes);
  }
};

const MAX_UNKNOWN = 6;
const MAX_MOVES = 20;
const MAX_EVENT_CARDS = 6;

/** Shortens texts to what the app can draw, so that one long note does not cost the whole diagram. */
export const fitDiagram = (diagram: AiDiagram): AiDiagram => {
  const short = (text: string | null, max: number) => (text === null ? null : clip(text, max));
  const unknown = diagram.unknown.slice(0, MAX_UNKNOWN).map((text) => clip(text, 160));
  switch (diagram.type) {
    case 'family_tree':
      return {
        ...diagram,
        people: diagram.people.map((person) => ({
          ...person,
          label: clip(person.label, 80),
          note: short(person.note, 80),
        })),
        links: diagram.links.map((link) => ({ ...link, label: short(link.label, 40) })),
        unknown,
      };
    case 'positions':
      return {
        ...diagram,
        topLabel: short(diagram.topLabel, 40),
        items: diagram.items.map((item) => ({ ...item, label: clip(item.label, 80) })),
        moves: diagram.moves.slice(0, MAX_MOVES).map((move) => ({ ...move, label: short(move.label, 60) })),
        unknown,
      };
    case 'timeline':
      return {
        ...diagram,
        events: diagram.events.map((event) => ({
          ...event,
          label: clip(event.label, 120),
          when: short(event.when, 60),
          cards: event.cards.slice(0, MAX_EVENT_CARDS),
        })),
        unknown,
      };
    case 'places':
      return {
        ...diagram,
        places: diagram.places.map((place) => ({ ...place, label: clip(place.label, 80) })),
        links: diagram.links.map((link) => ({ ...link, distance: short(link.distance, 60) })),
        unknown,
      };
  }
};

const visualItem = (key: string, visual: AiVisual): AuditItem =>
  visual.type === 'picture'
    ? {
        key,
        text: `Picture. ${[visual.caption, visual.drawing, `Search: ${[visual.search, ...visual.otherSearches].join(' / ')}`].join('. ')}`,
        quotes: [],
      }
    : {
        key,
        text: `Diagram. ${[visual.caption, ...diagramTexts(visual.diagram)].filter(Boolean).join('. ')}`,
        quotes: diagramQuotes(visual.diagram).map(({ quote }) => quote),
      };

export const recapItems = (recap: AiRecap): AuditItem[] => {
  const words = (quotes: AiQuote[]) => quotes.map(({ quote }) => quote);
  const item = (key: string, text: string, quotes: string[] = []): AuditItem => ({ key, text, quotes });
  return [
    item('summary', recap.summary),
    ...recap.points.flatMap((point, i) => [
      item(`points.${i}`, `${point.title}. ${point.text}`, words(point.quotes)),
      ...(point.visual ? [visualItem(`points.${i}.visual`, point.visual)] : []),
    ]),
    ...recap.explained.map((entry, i) =>
      item(`explained.${i}`, `${entry.title} ${entry.text}`, words(entry.quotes)),
    ),
    ...recap.missed.map((entry, i) => item(`missed.${i}`, entry.text, words(entry.quotes))),
    ...recap.scenes.map((scene, i) =>
      item(`scenes.${i}`, `${scene.title}. ${scene.text}`, words(scene.quotes)),
    ),
    ...recap.cards.flatMap((card, i) => [
      item(`cards.${i}`, `The name of this ${card.kind} is known: ${card.name}`),
      ...(card.summary ? [item(`cards.${i}.summary`, `${card.name}: ${card.summary}`)] : []),
      ...card.aliases.map((alias, j) =>
        item(`cards.${i}.aliases.${j}`, `${card.name} is also called ${alias.name}`, [alias.quote]),
      ),
      ...card.facts.map((fact, j) =>
        item(`cards.${i}.facts.${j}`, `${card.name}: ${fact.text}`, [fact.quote]),
      ),
    ]),
    ...recap.relationships.map((tie, i) =>
      item(`relationships.${i}`, `${tieText(tie.from, tie.type, tie.to)} (${tie.label})`, [tie.quote]),
    ),
    ...recap.mysteries.flatMap((mystery, i) => [
      item(`mysteries.${i}`, `Open question: ${mystery.question}`),
      ...mystery.clues.map((clue, j) =>
        item(`mysteries.${i}.clues.${j}`, `Clue to "${mystery.question}": ${clue.text}`, [clue.quote]),
      ),
    ]),
    ...recap.proposedAnswers.map((proposal, i) =>
      item(
        `proposedAnswers.${i}`,
        `Answer to "${proposal.mystery}": ${proposal.answer}`,
        words(proposal.quotes),
      ),
    ),
    ...recap.suggestedQuestions.map((question, i) =>
      item(`suggestedQuestions.${i}`, `The read chapters can answer this question: ${question}`),
    ),
  ];
};

/** The bare text behind a key, when it can be written again. Everything else is only removed. */
export const rewritableText = (recap: AiRecap, key: string): string | null => {
  const [list, first, part, second] = key.split('.');
  const [i, j] = [Number(first), Number(second)];
  if (key === 'summary') return recap.summary;
  if (list === 'points' && part === undefined) return recap.points[i]?.text ?? null;
  if (list === 'explained') return recap.explained[i]?.text ?? null;
  if (list === 'missed') return recap.missed[i]?.text ?? null;
  if (list === 'scenes') return recap.scenes[i]?.text ?? null;
  if (list === 'cards' && part === 'summary') return recap.cards[i]?.summary ?? null;
  if (list === 'cards' && part === 'facts') return recap.cards[i]?.facts[j]?.text ?? null;
  if (list === 'mysteries' && part === 'clues') return recap.mysteries[i]?.clues[j]?.text ?? null;
  return null;
};

/** What the bare text behind a key is about, when the text alone does not tell. */
export const subjectOf = (recap: AiRecap, key: string): string | null => {
  const [list, first] = key.split('.');
  const i = Number(first);
  if (list === 'points') return recap.points[i]?.title ?? null;
  if (list === 'explained') return recap.explained[i]?.title ?? null;
  if (list === 'scenes') return recap.scenes[i]?.title ?? null;
  if (list === 'cards') return recap.cards[i]?.name ?? null;
  if (list === 'mysteries') return recap.mysteries[i]?.question ?? null;
  return null;
};

export interface Replacement {
  text: string;
  quotes: AiQuote[];
}

/** Puts rewritten texts in place. The keys stay valid, because nothing moves. */
export const replaceItems = (recap: AiRecap, by: ReadonlyMap<string, Replacement>): AiRecap => {
  const whole = <T extends { text: string; quotes: AiQuote[] }>(list: string, items: T[]): T[] =>
    items.map((item, i) => ({ ...item, ...by.get(`${list}.${i}`) }));
  const quoted = <T extends { text: string; quote: string }>(prefix: string, items: T[]): T[] =>
    items.map((item, j) => {
      const change = by.get(`${prefix}.${j}`);
      return change ? { ...item, text: change.text, quote: change.quotes[0]?.quote ?? '' } : item;
    });
  return {
    ...recap,
    summary: by.get('summary')?.text ?? recap.summary,
    points: whole('points', recap.points),
    explained: whole('explained', recap.explained),
    missed: whole('missed', recap.missed),
    scenes: whole('scenes', recap.scenes),
    cards: recap.cards.map((card, i) => ({
      ...card,
      summary: by.get(`cards.${i}.summary`)?.text ?? card.summary,
      facts: quoted(`cards.${i}.facts`, card.facts),
    })),
    mysteries: recap.mysteries.map((mystery, i) => ({
      ...mystery,
      clues: quoted(`mysteries.${i}.clues`, mystery.clues),
    })),
  };
};

/** Removes the statements with these keys. A card without its name goes, and so does a mystery. */
export const removeItems = (recap: AiRecap, keys: ReadonlySet<string>): AiRecap => {
  const keep = <T>(list: string, items: T[]): T[] => items.filter((_, i) => !keys.has(`${list}.${i}`));
  // Nested lists are filtered first, while the keys still fit.
  return {
    ...recap,
    summary: keys.has('summary') ? '' : recap.summary,
    points: keep(
      'points',
      recap.points.map((point, i) => (keys.has(`points.${i}.visual`) ? { ...point, visual: null } : point)),
    ),
    explained: keep('explained', recap.explained),
    missed: keep('missed', recap.missed),
    scenes: keep('scenes', recap.scenes),
    cards: keep(
      'cards',
      recap.cards.map((card, i) => ({
        ...card,
        summary: keys.has(`cards.${i}.summary`) ? '' : card.summary,
        aliases: keep(`cards.${i}.aliases`, card.aliases),
        facts: keep(`cards.${i}.facts`, card.facts),
      })),
    ),
    relationships: keep('relationships', recap.relationships),
    mysteries: keep(
      'mysteries',
      recap.mysteries.map((mystery, i) => ({
        ...mystery,
        clues: keep(`mysteries.${i}.clues`, mystery.clues),
      })),
    ),
    proposedAnswers: keep('proposedAnswers', recap.proposedAnswers),
    suggestedQuestions: keep('suggestedQuestions', recap.suggestedQuestions),
  };
};
