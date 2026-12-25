import type { Card, Relationship } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { relationsFrom, roleOfFrom } from './words';

type Type = Relationship['type'];
const card = (name: string, kind: Card['kind'] = 'character') => ({ id: name, name, kind }) as Card;
const tie = (direction: 'from' | 'to', type: Type, label: string, other = card('Orrin')) => ({
  relationship: { type, label } as Relationship,
  other,
  direction,
});
const labels = (...ties: ReturnType<typeof tie>[]) => relationsFrom(ties).map((relation) => relation.labels);

describe('what somebody is to the open card', () => {
  it.each<[Type, string, string]>([
    ['sibling', 'older brother of', 'Older brother'],
    ['spouse', 'wife of', 'Wife'],
    ['relative', 'uncle of', 'Uncle'],
    ['leads', 'commander', 'Commander'],
    ['serves', 'soldier in his squad', 'Soldier'],
    ['serves', 'served as assassin', 'Assassin'],
    ['leads', 'superior who blackmails him', 'Superior'],
    ['leads', 'princess of', 'Princess'],
    ['other', 'betrothed to', 'Betrothed'],
    // A label that is no role gives way to the word for its type.
    ['ally', 'helps him', 'Ally'],
    ['enemy', 'has him branded', 'Enemy'],
    ['sibling', "may be the king's sister", 'Sibling'],
    ['other', 'wants to convert', 'Wants to convert'],
  ])('%s "%s" is "%s"', (type, label, expected) => {
    expect(roleOfFrom({ type, label })).toBe(expected);
    expect(labels(tie('to', type, label))).toEqual([[expected]]);
  });

  it.each<[Type, string, string, Card['kind']?]>([
    ['parent', 'mother of', 'Child'],
    ['sibling', 'older brother of', 'Sibling'],
    ['spouse', 'wife of', 'Spouse'],
    ['relative', 'uncle of', 'Niece or nephew'],
    ['relative', 'grandmother', 'Grandchild'],
    ['relative', 'cousin of', 'Cousin'],
    ['relative', 'great-aunt of', 'Relative'],
    ['serves', 'squadleader in his army', 'Leader'],
    ['leads', 'captain of', 'Follower'],
    ['leads', 'captain of', 'Group', 'group'],
    ['leads', 'king of', 'Place', 'place'],
    ['member', 'youngest child', 'Group', 'group'],
    ['other', 'betrothed of', 'Betrothed'],
    ['other', 'wants to convert', 'Connected'],
  ])('turns %s "%s" round into "%s"', (type, label, expected, kind) => {
    expect(labels(tie('from', type, label, card('Orrin', kind)))).toEqual([[expected]]);
  });
});

it('lists everybody once, family first, with the word of the book before the general one', () => {
  const orrin = card('Orrin');
  const guard = card('Night Guard', 'group');
  const relations = relationsFrom([
    tie('from', 'member', 'guard', guard),
    tie('from', 'leads', 'captain', guard),
    tie('from', 'sibling', 'younger sister', orrin),
    tie('to', 'ally', 'helps her', orrin),
    tie('to', 'sibling', 'older brother of', orrin),
  ]);
  expect(relations.map(({ other, labels }) => [other.name, labels])).toEqual([
    ['Orrin', ['Older brother', 'Ally']],
    ['Night Guard', ['Group']],
  ]);
});
