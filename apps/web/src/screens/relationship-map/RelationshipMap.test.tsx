import type { Id } from '@epigraph/shared';
import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import RelationshipMap from './index';

const read = (upTo: number) => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(upTo) })));
afterEach(() => {
  vi.unstubAllGlobals();
  read(9);
});

const open = (cardId?: Id, extra = '') => {
  const router = createMemoryRouter(
    [
      { path: patterns.relationshipMap, element: <RelationshipMap /> },
      { path: '*', element: null },
    ],
    { initialEntries: [paths.relationshipMap(fixtureIds.book, cardId) + extra] },
  );
  render(<RouterProvider router={router} />);
  return router;
};

it('puts a person of the map in the middle, and opens the card of the one who stands there', async () => {
  const router = open(fixtureCardId('Tessa Venn'));
  const map = (name: string) =>
    screen.getByRole('region', {
      name: `Map of the relationships of ${name}. The same people are listed below.`,
    });
  await userEvent.click(within(map('Tessa Venn')).getByRole('link', { name: /Isolde Venn/ }));
  expect(router.state.location.search).toBe(`?card=${fixtureCardId('Isolde Venn')}`);
  await userEvent.click(within(map('Isolde Venn')).getByRole('link', { name: 'Isolde Venn' }));
  expect(router.state.location.pathname).toBe(
    paths.cardDetail(fixtureIds.book, fixtureCardId('Isolde Venn')),
  );
});

it('lets the reader choose another person where no list stands beside the map', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const router = open(fixtureCardId('Tessa Venn'));
  await userEvent.click(screen.getByRole('button', { name: 'Change person' }));
  const sheet = screen.getByRole('dialog', { name: 'Choose a person' });
  await userEvent.type(within(sheet).getByRole('searchbox'), 'odile');
  await userEvent.click(within(sheet).getByRole('button', { name: /Odile Venn/ }));
  expect(router.state.location.search).toBe(`?card=${fixtureCardId('Odile Venn')}`);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('lists the same people as text and follows the filter', async () => {
  const router = open(fixtureCardId('Odile Venn'));
  const list = () => screen.getAllByRole('list').at(-1) as HTMLElement;
  expect(within(list()).getByRole('link', { name: /Lamp Watch/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Family' }));
  expect(router.state.location.search).toContain('show=family');
  expect(within(list()).queryByRole('link', { name: /Lamp Watch/ })).toBeNull();
  expect(within(list()).getByRole('link', { name: /Marten Venn/ })).toBeInTheDocument();
});

it('keeps the chosen view in the address and draws the tree', async () => {
  const router = open(fixtureCardId('Tessa Venn'));
  await userEvent.click(screen.getByRole('radio', { name: 'Family tree' }));
  expect(router.state.location.search).toContain('view=tree');
  const tree = screen.getByRole('region', { name: 'Family tree of Tessa Venn' });
  await userEvent.click(within(tree).getByRole('button', { name: 'Marten Venn' }));
  expect(router.state.location.pathname).toBe(
    paths.cardDetail(fixtureIds.book, fixtureCardId('Marten Venn')),
  );
});

it('starts with somebody when no card is named', () => {
  open();
  expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Relationship map');
});

it('says when nothing is known yet', () => {
  read(0);
  open();
  expect(screen.getByText('No relationships yet')).toBeInTheDocument();
});

it('shows nothing about a card whose chapters are not ticked', () => {
  read(0);
  open(fixtureCardId('The keeper'));
  expect(screen.getByText('This card cannot be shown')).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent('keeper');
  expect(document.title).not.toContain('keeper');
});

it('zooms with the buttons and goes back', async () => {
  open(fixtureCardId('Tessa Venn'));
  const reset = screen.getByRole('button', { name: 'Reset view' });
  expect(reset).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(reset).toBeEnabled();
  await userEvent.click(reset);
  expect(reset).toBeDisabled();
});
