import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBrowserRouter, Link, RouterProvider } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { paths, patterns } from '../routes';
import { Page } from './page';

const book = 'b1';
const cards = { label: 'Cards', to: paths.cards(book) };
const routes = [
  {
    path: patterns.chapterRecap,
    element: (
      <Page title="Recap">
        <Link to={paths.cardDetail(book, 'c1')}>To the card</Link>
      </Page>
    ),
  },
  { path: patterns.cards, element: <Page title="Cards">All cards</Page> },
  {
    path: patterns.cardDetail,
    element: (
      <Page title="Card" back={cards}>
        One card
      </Page>
    ),
  },
];

const open = (address: string) => {
  window.history.replaceState(null, '', address);
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  return router;
};

afterEach(() => window.history.replaceState(null, '', '/'));

it('goes back to the screen the reader came from and names it', async () => {
  const router = open(paths.chapterRecap(book, 'c5'));
  await userEvent.click(screen.getByRole('link', { name: 'To the card' }));
  // A picture was changed: the card stands twice in the history, and one tap leaves both.
  await act(() => router.navigate(paths.cardDetail(book, 'c1')));
  await userEvent.click(screen.getByRole('button', { name: 'Recap' }));
  await expect.poll(() => router.state.location.pathname).toBe(paths.chapterRecap(book, 'c5'));
  expect(router.state.historyAction).toBe('POP');
});

it('leads to the list after a direct link', () => {
  open(paths.cardDetail(book, 'c1'));
  expect(screen.getByRole('link', { name: 'Cards' })).toHaveAttribute('href', paths.cards(book));
});
