import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../App';
import { fixtureStore, rowsFrom } from '../data/fixture';
import { paths } from '../routes';

/** Screens with a list beside the detail. */
const { book } = fixtureIds;
const card = fixtureCardId('Tessa Venn');

const open = (...addresses: string[]) => {
  const router = createMemoryRouter(routes, { initialEntries: addresses });
  render(<RouterProvider router={router} />);
  return router;
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !query.includes('1360'),
    addEventListener() {},
    removeEventListener() {},
  }));
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(9) })));
});

it('leads from the pictures of a card back to the card', async () => {
  const router = open(paths.imagePicker(book, { cardId: card }));
  const main = await screen.findByRole('main');
  await userEvent.click(await within(main).findByRole('button', { name: 'Tessa Venn' }));
  expect(router.state.location.pathname).toBe(paths.cardDetail(book, card));
});

it('says that a filter of the mysteries is empty', async () => {
  const router = open(paths.mysteryDetail(book, fixtureMysteryId(LAMP_MYSTERY)));
  await userEvent.click(await screen.findByRole('radio', { name: 'Mine' }));
  expect(await screen.findByText('You have not added a mystery yet.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Open' }));
  await screen.findByRole('heading', { level: 1, name: /./ });
  expect(router.state.location.pathname).toMatch(/\/mysteries\/.+/);
});

it('lists interludes under their own heading, not under the part before them', async () => {
  open(paths.chapterRecap(book, fixtureIds.chapter(8)));
  const list = await screen.findByRole('navigation', { name: 'Chapters' });
  const headings = within(list)
    .getAllByRole('heading')
    .map((heading) => heading.textContent);
  expect(headings).toEqual(['The Flood', 'Interludes', 'The Long Ebb']);
});

it('offers a way out of a new note that was begun on another screen', async () => {
  const router = open(paths.cardDetail(book, card));
  await screen.findByRole('heading', { level: 1, name: 'Tessa Venn' });
  const address = `${paths.notes(book)}?target=card:${card}`;
  await router.navigate(address);
  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Tessa Venn' })).toBeInTheDocument();
});

it('leaves the line about updated cards out while a search finds nothing', async () => {
  open(paths.cards(book));
  expect(await screen.findByRole('button', { name: 'Mark as seen' })).toBeInTheDocument();
  await userEvent.type(screen.getByRole('searchbox'), 'qqq');
  expect(screen.queryByRole('button', { name: 'Mark as seen' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
});
