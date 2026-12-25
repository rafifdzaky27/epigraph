import type { AiDiagram, AiQuote } from '../ai';
import type { Source } from '../content';
import { Diagram } from '../diagrams';

export interface DiagramLookup {
  /** The card for a key or a name, or null when there is none. */
  card: (ref: string) => string | null;
  /** The checked source for a quote, or null when the quote is not in a read chapter. */
  source: (quote: AiQuote) => Source | null;
}

/**
 * Turns a diagram from the AI into one that may be shown. Every link, event or position without a checked
 * quote is dropped, then every node that is left without a purpose. Returns null when too little remains.
 */
export const resolveDiagram = (
  input: AiDiagram,
  lookup: DiagramLookup,
): { diagram: Diagram; sources: Source[] } | null => {
  const sources: Source[] = [];
  const proven = <T extends { quotes: AiQuote[] }>(items: T[]): Omit<T, 'quotes'>[] =>
    items.flatMap(({ quotes, ...item }) => {
      const found = quotes.map(lookup.source).filter((source) => source !== null);
      sources.push(...found);
      return found.length > 0 ? [item] : [];
    });
  const card = (ref: string | null) => (ref === null ? null : lookup.card(ref));
  const linked = <L extends { from: string; to: string }>(links: L[], ids: ReadonlySet<string>): L[] =>
    links.filter((link) => link.from !== link.to && ids.has(link.from) && ids.has(link.to));
  const used = (links: { from: string; to: string }[]) =>
    new Set(links.flatMap((link) => [link.from, link.to]));

  const build = (): unknown => {
    switch (input.type) {
      case 'family_tree': {
        const links = linked(proven(input.links), new Set(input.people.map((person) => person.id)));
        const keep = used(links);
        const people = input.people
          .filter((person) => keep.has(person.id))
          .map((person) => ({
            id: person.id,
            label: person.label,
            cardId: card(person.card),
            note: person.note,
          }));
        return { type: input.type, people, links, unknown: input.unknown };
      }
      case 'positions': {
        const items = proven(input.items).map(({ card: ref, ...item }) => ({ ...item, cardId: card(ref) }));
        const moves = linked(proven(input.moves), new Set(items.map((item) => item.id)));
        return { ...input, items, moves };
      }
      case 'timeline': {
        const events = input.events.flatMap(({ quotes, cards, ...event }) => {
          const found = quotes.map(lookup.source).filter((source) => source !== null);
          sources.push(...found);
          const first = found[0];
          if (!first) return [];
          const cardIds = cards.map(lookup.card).filter((id) => id !== null);
          return [{ ...event, chapterId: first.chapterId, cardIds }];
        });
        return { type: input.type, events, unknown: input.unknown };
      }
      case 'places': {
        const links = linked(proven(input.links), new Set(input.places.map((place) => place.id)));
        const keep = used(links);
        const places = input.places
          .filter((place) => keep.has(place.id))
          .map((place) => ({ id: place.id, label: place.label, cardId: card(place.card) }));
        return { type: input.type, places, links, unknown: input.unknown };
      }
    }
  };

  const parsed = Diagram.safeParse(build());
  return parsed.success && sources.length > 0
    ? { diagram: parsed.data, sources: uniqueSources(sources) }
    : null;
};

export const uniqueSources = (sources: readonly Source[]): Source[] => {
  const seen = new Set<string>();
  return sources.filter((source) => {
    const key = `${source.chapterId}|${source.quote}`;
    return !seen.has(key) && seen.add(key);
  });
};
