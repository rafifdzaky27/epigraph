import type { Diagram } from '@epigraph/shared';
import { bareRole } from './roles';

const FAMILY = { parent: 'is a parent of', sibling: 'is a sibling of', spouse: 'is the partner of' } as const;

const count = (n: number, word: string) => `${word} ${n}`;

/** What the lines and positions of a drawing say, for people who do not see them. */
export const diagramFacts = (diagram: Diagram): string[] => {
  switch (diagram.type) {
    case 'family_tree': {
      const names = new Map(diagram.people.map(({ id, label }) => [id, label]));
      return diagram.links.map(({ kind, from, to, label }) => {
        const fact = `${names.get(from)} ${FAMILY[kind]} ${names.get(to)}`;
        return label ? `${fact} (${bareRole(label)})` : fact;
      });
    }
    case 'places': {
      const names = new Map(diagram.places.map(({ id, label }) => [id, label]));
      return diagram.links.map(({ from, to, direction, distance }) => {
        const words =
          direction === null
            ? 'is connected to'
            : direction === 'next_to'
              ? 'is next to'
              : ['above', 'below', 'inside'].includes(direction)
                ? `is ${direction}`
                : `is ${direction} of`;
        return `${names.get(from)} ${words} ${names.get(to)}${distance ? ` (${distance})` : ''}`;
      });
    }
    case 'positions':
      return diagram.items.map(
        ({ label, col, row }) => `${label}: ${count(row + 1, 'row')}, ${count(col + 1, 'column')}`,
      );
    case 'timeline':
      return [];
  }
};
