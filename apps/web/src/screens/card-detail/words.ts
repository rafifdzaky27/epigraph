import type { Card, CardKind, Id, Relationship, RelationshipType } from '@epigraph/shared';
import { bareRole } from '../../diagrams/roles';

export const KIND_NAMES: Record<CardKind, string> = {
  character: 'Character',
  place: 'Place',
  group: 'Group',
  creature: 'Creature',
  object: 'Object',
  term: 'Term',
};

export const SUMMARY_HEADINGS: Record<CardKind, string> = {
  character: 'Who is this?',
  place: 'What is this place?',
  group: 'Who are they?',
  creature: 'What is this creature?',
  object: 'What is this?',
  term: 'What does it mean?',
};

/** Labels come from the AI or the book and start with a small letter most of the time. */
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A label that tells what somebody does ("helps him") instead of a role. */
const SENTENCE = /^(is|was|were|may|might|can|could|has|had|seems|[a-z]*[^\W\dsu_]s)(\s|$)/i;
const MUTUAL =
  /^(fellow .+|(close |best |old |childhood )?friend|cousin|rival|colleague|companion|betrothed)s?$/i;
const TO_MARRY = /^(to marry|to be married|engaged)$/i;

/** True in both directions, and without the sex that nobody stated. */
const NEUTRAL: Record<RelationshipType, { from: string; to: string }> = {
  parent: { from: 'Parent', to: 'Child' },
  sibling: { from: 'Sibling', to: 'Sibling' },
  spouse: { from: 'Spouse', to: 'Spouse' },
  relative: { from: 'Relative', to: 'Relative' },
  serves: { from: 'Follower', to: 'Leader' },
  leads: { from: 'Leader', to: 'Follower' },
  member: { from: 'Member', to: 'Group' },
  ally: { from: 'Ally', to: 'Ally' },
  enemy: { from: 'Enemy', to: 'Enemy' },
  same_as: { from: 'Same person', to: 'Same person' },
  other: { from: 'Connected', to: 'Connected' },
};

const OPPOSITE: [RegExp, string][] = [
  [/^grand(mother|father|parent)$/i, 'Grandchild'],
  [/^grand(son|daughter|child)$/i, 'Grandparent'],
  [/^(uncle|aunt)$/i, 'Niece or nephew'],
  [/^(niece|nephew)$/i, 'Uncle or aunt'],
];

const TAUGHT = /^(former )?(ward|pupil|apprentice|student)$/i;
const OWNED = /^(former )?slave$/i;
const OVER = /^former /i;

type Tie = Pick<Relationship, 'type' | 'label'>;

/** What the card of `from` is to the card of `to`. */
export const roleOfFrom = ({ type, label }: Tie): string => {
  if (type === 'same_as') return NEUTRAL.same_as.from;
  const role = bareRole(label);
  if (type !== 'other' && SENTENCE.test(role)) return NEUTRAL[type].from;
  return TO_MARRY.test(role) ? 'Betrothed' : capital(role);
};

/** What the card of `to` is to the card of `from`. The label describes only `from`, so the type decides. */
const roleOfTo = (tie: Tie, kind: CardKind): string => {
  const { type } = tie;
  const role = roleOfFrom(tie);
  if (type === 'relative' || type === 'ally' || type === 'enemy' || type === 'other') {
    if (MUTUAL.test(role)) return role;
  }
  const over = OVER.test(role) ? (word: string) => `Former ${word.toLowerCase()}` : (word: string) => word;
  if (TAUGHT.test(role)) return over('Teacher');
  if (OWNED.test(role)) return over('Owner');
  if (type === 'relative') return OPPOSITE.find(([words]) => words.test(role))?.[1] ?? NEUTRAL.relative.to;
  if (['serves', 'leads', 'member', 'other'].includes(type)) {
    if (kind !== 'character' && kind !== 'creature') return KIND_NAMES[kind];
    if (type === 'member') return NEUTRAL.serves.to;
  }
  return type === 'serves' || type === 'leads' ? over(NEUTRAL[type].to) : NEUTRAL[type].to;
};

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

export interface Relation {
  other: Card;
  /** What the other one is to the open card, the most telling word first. */
  labels: string[];
}

/** Everyone tied to a card, once each, family first. `direction` is the side on which the open card stands. */
export const relationsFrom = (
  ties: readonly { relationship: Relationship; other: Card; direction: 'from' | 'to' }[],
): Relation[] => {
  const rank = ({ relationship }: (typeof ties)[number]) => ORDER.indexOf(relationship.type);
  const found = new Map<Id, (typeof ties)[number][]>();
  for (const tie of ties) found.set(tie.other.id, [...(found.get(tie.other.id) ?? []), tie]);
  return [...found.values()]
    .map((own) => own.sort((a, b) => rank(a) - rank(b)))
    .sort(([a], [b]) => (a && b ? rank(a) - rank(b) || a.other.name.localeCompare(b.other.name) : 0))
    .flatMap((own) => {
      const other = own[0]?.other;
      if (!other) return [];
      const exact = own.filter(({ direction }) => direction === 'to');
      const words = [
        ...exact.map(({ relationship }) => roleOfFrom(relationship)),
        ...own
          .filter(({ direction }) => direction === 'from')
          // "Brother" says more than "Sibling", so the general word is not added to the exact one.
          .filter(({ relationship: { type } }) => !exact.some((tie) => tie.relationship.type === type))
          .map(({ relationship }) => roleOfTo(relationship, other.kind)),
      ];
      const telling = words.filter((word) => word !== NEUTRAL.other.to);
      return [{ other, labels: [...new Set(telling.length > 0 ? telling : words)] }];
    });
};
