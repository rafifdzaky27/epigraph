import type { Card, FamilyTreeDiagram, Id, Relationship, RelationshipType } from '@epigraph/shared';

export type Filter = 'all' | 'family' | 'allies' | 'enemies' | 'other';

export const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'family', label: 'Family' },
  { value: 'allies', label: 'Allies' },
  { value: 'enemies', label: 'Enemies' },
  { value: 'other', label: 'Other' },
];

const GROUPS: Record<RelationshipType, Exclude<Filter, 'all'>> = {
  parent: 'family',
  sibling: 'family',
  spouse: 'family',
  relative: 'family',
  serves: 'allies',
  member: 'allies',
  leads: 'allies',
  ally: 'allies',
  enemy: 'enemies',
  same_as: 'other',
  other: 'other',
};

export const inFilter = (filter: Filter) => (row: Relationship) =>
  filter === 'all' || GROUPS[row.type] === filter;

const ORDER: RelationshipType[] = [
  'same_as',
  'parent',
  'spouse',
  'sibling',
  'relative',
  'serves',
  'leads',
  'member',
  'ally',
  'enemy',
  'other',
];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What the other person is when the stored label describes the open person. */
const inverse = (row: Relationship, subject: string): string => {
  switch (row.type) {
    case 'parent':
      return 'Child';
    case 'sibling':
      return 'Sibling';
    case 'spouse':
      return 'Partner';
    case 'same_as':
      return 'Same person';
    case 'ally':
      return 'Ally';
    case 'enemy':
      return 'Enemy';
    // The book's own word has no safe opposite, so it stays with the person it describes.
    default:
      return `${subject}: ${row.label}`;
  }
};

export interface Relation {
  other: Card;
  /** From the side of the other person, the most telling one first. */
  labels: string[];
}

/** Everyone directly related to a person, once each. Family comes first. */
export const relationsOf = (
  subject: Card,
  cards: ReadonlyMap<Id, Card>,
  rows: readonly Relationship[],
): Relation[] => {
  const found = new Map<Id, { other: Card; rank: number; exact: Relationship[]; seen: Relationship[] }>();
  for (const row of rows) {
    if (row.fromCardId === row.toCardId) continue;
    const describesOther = row.toCardId === subject.id;
    if (!describesOther && row.fromCardId !== subject.id) continue;
    const other = cards.get(describesOther ? row.fromCardId : row.toCardId);
    if (!other) continue;
    const entry = found.get(other.id) ?? { other, rank: ORDER.length, exact: [], seen: [] };
    entry.rank = Math.min(entry.rank, ORDER.indexOf(row.type));
    entry[describesOther ? 'exact' : 'seen'].push(row);
    found.set(other.id, entry);
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || a.other.name.localeCompare(b.other.name))
    .map(({ other, exact, seen }) => ({
      other,
      labels: [
        ...new Set([
          ...exact.map((row) => (row.type === 'same_as' ? 'Same person' : capital(row.label))),
          ...seen
            // "Brother" says more than "Sibling", so the general word is not added to the exact one.
            .filter(({ type }) => !exact.some((row) => row.type === type))
            .map((row) => inverse(row, subject.name)),
        ]),
      ],
    }));
};

/** The person to start with: the one with the most relationships. */
export const mostConnected = (cards: readonly Card[], rows: readonly Relationship[]): Card | undefined => {
  const count = ({ id }: Card) => rows.filter((row) => row.fromCardId === id || row.toCardId === id).length;
  return cards.reduce<Card | undefined>(
    (best, card) => (best === undefined || count(card) > count(best) ? card : best),
    undefined,
  );
};

export const MAX_ON_MAP = 24;

/** The people around someone, as far as the map stays readable. `steps` is null when everyone fits. */
export const neighbourhood = (
  subjectId: Id,
  rows: readonly Relationship[],
): { ids: Id[]; steps: number | null } => {
  const reached = new Set([subjectId]);
  for (let steps = 0; ; steps += 1) {
    const next = new Set(
      rows.flatMap(({ fromCardId: from, toCardId: to }) => {
        if (reached.has(from) === reached.has(to)) return [];
        return [reached.has(from) ? to : from];
      }),
    );
    if (next.size === 0) return { ids: [...reached], steps: null };
    // Direct relationships are always complete.
    if (steps > 0 && reached.size + next.size > MAX_ON_MAP) return { ids: [...reached], steps };
    for (const id of next) reached.add(id);
  }
};

/** Words that the lines of a tree already say. */
const PLAIN = new Set(
  'parent mother father son daughter child sibling brother sister spouse husband wife partner'.split(' '),
);

const LINE_KINDS: Partial<Record<RelationshipType, FamilyTreeDiagram['links'][number]['kind']>> = {
  parent: 'parent',
  sibling: 'sibling',
  spouse: 'spouse',
};

export interface Family {
  people: FamilyTreeDiagram['people'];
  links: FamilyTreeDiagram['links'];
  /** Family relationships that no line shows, as sentences. */
  rest: string[];
}

/** The family that the statements join to a person. */
export const familyOf = (
  subjectId: Id,
  cards: ReadonlyMap<Id, Card>,
  rows: readonly Relationship[],
): Family => {
  const drawn = rows.filter(
    ({ type, fromCardId, toCardId }) =>
      LINE_KINDS[type] && fromCardId !== toCardId && cards.has(fromCardId) && cards.has(toCardId),
  );
  const ids = new Set([subjectId]);
  for (const id of ids) {
    for (const { fromCardId, toCardId } of drawn) {
      if (fromCardId === id) ids.add(toCardId);
      if (toCardId === id) ids.add(fromCardId);
    }
  }
  const links = new Map<string, FamilyTreeDiagram['links'][number]>();
  for (const { type, fromCardId: from, toCardId: to, label } of drawn) {
    const kind = LINE_KINDS[type];
    if (!kind || !ids.has(from)) continue;
    const pair = kind === 'parent' ? [from, to] : [from, to].sort();
    const key = `${kind}|${pair.join('|')}`;
    const special = PLAIN.has(label.trim().toLowerCase()) ? null : label;
    links.set(key, { kind, from, to, label: links.get(key)?.label ?? special });
  }
  const name = (id: Id) => cards.get(id)?.name ?? '';
  return {
    people: [...ids].flatMap((id) => {
      const card = cards.get(id);
      return card ? [{ id, label: card.name, cardId: id, note: null }] : [];
    }),
    links: [...links.values()],
    rest: rows
      .filter(
        ({ type, fromCardId, toCardId }) =>
          type === 'relative' &&
          cards.has(fromCardId) &&
          cards.has(toCardId) &&
          (ids.has(fromCardId) || ids.has(toCardId)),
      )
      .map((row) => `${name(row.fromCardId)} is ${row.label} to ${name(row.toCardId)}.`),
  };
};
