import type { Diagram, SyncRow } from '@epigraph/shared';
import { allOrds, fixtureCardId, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureStore, rowsFrom } from '../data/fixture';
import { DiagramView } from './index';

const rows = (read: number[]) => tinyNovelRows({ read });
afterEach(() => fixtureStore.reset(rowsFrom(rows(allOrds(9)))));

const diagrams = (list: SyncRow[]) => {
  const found: { diagram: Diagram; caption: string }[] = [];
  const walk = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return;
    if ('type' in value && value.type === 'diagram' && 'diagram' in value) {
      found.push(value as unknown as { diagram: Diagram; caption: string });
    }
    Object.values(value).forEach(walk);
  };
  walk(list);
  return found;
};

const get = (type: Diagram['type']) => {
  const found = diagrams(rows(allOrds())).find(({ diagram }) => diagram.type === type);
  if (!found) throw new Error(`The fixture has no ${type}`);
  return found;
};

it('opens the card of a place and leaves places without a card as text', async () => {
  const open = vi.fn();
  render(<DiagramView {...get('places')} onOpenCard={open} />);
  await userEvent.click(screen.getByRole('button', { name: 'Gull Rock' }));
  expect(open).toHaveBeenCalledWith(fixtureCardId('Gull Rock'));
  expect(screen.queryByRole('button', { name: 'Harrow Quay' })).toBeNull();
  expect(screen.getByText('Gull Rock is north of Harrow Quay (half a mile)')).toBeInTheDocument();
  expect(screen.getByText(/Not stated so far/)).toBeInTheDocument();
});

it('does not offer a card that the reader cannot see', () => {
  fixtureStore.reset(rowsFrom(rows([0])));
  render(<DiagramView {...get('timeline')} onOpenCard={() => undefined} />);
  expect(screen.queryByRole('button', { name: 'Isolde Venn' })).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
});

it('gives numbers and a key to positions without room for names', async () => {
  const open = vi.fn();
  const diagram: Diagram = {
    type: 'positions',
    cols: 12,
    rows: 2,
    topLabel: null,
    unknown: [],
    moves: [],
    items: Array.from({ length: 12 }, (_, col) => ({
      id: `g${col}`,
      label: col === 0 ? 'Tessa Venn' : 'Guard',
      cardId: col === 0 ? fixtureCardId('Tessa Venn') : null,
      kind: 'person' as const,
      col,
      row: 1,
    })),
  };
  render(<DiagramView diagram={diagram} caption="The guards" onOpenCard={open} />);
  const key = screen.getAllByRole('list')[0];
  expect(key && within(key).getAllByRole('listitem')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: /Tessa Venn/ }));
  expect(open).toHaveBeenCalledWith(fixtureCardId('Tessa Venn'));
});

it('says every family link in words', () => {
  const { diagram, caption } = get('family_tree');
  render(<DiagramView diagram={diagram} caption={caption} />);
  expect(screen.getByText('Odile Venn is a parent of Marten Venn')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});
