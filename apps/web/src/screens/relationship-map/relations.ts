import type { Card, FamilyTreeDiagram, Id, Relationship, RelationshipType } from '@epigraph/shared';
import { isPlainRole } from '../../diagrams/roles';
import { type Relation, relationsFrom, roleOfFrom } from '../card-detail/words';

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

/** Everyone directly related to a person. */
export const relationsOf = (
  subject: Card,
  cards: ReadonlyMap<Id, Card>,
  rows: readonly Relationship[],
): Relation[] =>
  relationsFrom(
    rows.flatMap((relationship) => {
      const { fromCardId: from, toCardId: to } = relationship;
      if (from === to || (from !== subject.id && to !== subject.id)) return [];
      const direction = from === subject.id ? 'from' : 'to';
      const other = cards.get(direction === 'from' ? to : from);
      return other ? [{ relationship, other, direction } as const] : [];
    }),
  );

/** The person to start with: the one with the most relationships. */
export const mostConnected = (cards: readonly Card[], rows: readonly Relationship[]): Card | undefined => {
  const count = ({ id }: Card) => rows.filter((row) => row.fromCardId === id || row.toCardId === id).length;
  return cards.reduce<Card | undefined>(
    (best, card) => (best === undefined || count(card) > count(best) ? card : best),
    undefined,
  );
};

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
    const role = roleOfFrom({ type, label });
    const special = isPlainRole(role) ? null : role;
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
      .map((row) => {
        const role = roleOfFrom(row).toLowerCase();
        const article = /^[aeiou]/.test(role) ? 'an' : 'a';
        return `${name(row.fromCardId)} is ${article} ${role} of ${name(row.toCardId)}.`;
      }),
  };
};
