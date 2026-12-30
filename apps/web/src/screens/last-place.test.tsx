import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routes } from '../App';
import { fixtureStore, rowsFrom } from '../data/fixture';
import { paths } from '../routes';

/** The way back and the tabs, with the history of a real browser and the real screens. */
const { book } = fixtureIds;
const card = paths.cardDetail(book, fixtureCardId('Tessa Venn'));
const recap = paths.chapterRecap(book, fixtureIds.chapter(8));

/**
 * The router knows the new address before the screen is there, and until then the old screen still has its own way
 * back. A click on that one can be lost.
 */
let left: HTMLElement | null = null;
const isShown = () => waitFor(() => expect(screen.getByRole('main')).not.toBe(left));

const open = async (address: string) => {
  window.history.replaceState(null, '', address);
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  // A screen that was left while it was loading is no place to go back to.
  await screen.findByRole('main');
  const at = () => router.state.location.pathname;
  return {
    at,
    go: async (to: string) => {
      left = screen.getByRole('main');
      await act(() => router.navigate(to));
      await isShown();
    },
    arrive: async (path: string) => {
      await expect.poll(at).toBe(path);
      await isShown();
    },
  };
};
const tab = async (name: string) => {
  const [bar] = await screen.findAllByRole('navigation', { name: 'Book' });
  const link = within(bar as HTMLElement).getByRole('link', { name });
  await userEvent.click(link);
  // The screen behind the tab is there.
  await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'));
};
const back = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  left = screen.getByRole('main');
  await userEvent.click(button);
};

let isWide = false;
beforeEach(() => {
  isWide = false;
  left = null;
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: isWide,
    addEventListener() {},
    removeEventListener() {},
  }));
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(9) })));
});
afterEach(() => window.history.replaceState(null, '', '/'));

it('goes on in the recap after a look at another tab', async () => {
  const { arrive } = await open(recap);
  await tab('Mysteries');
  await arrive(paths.mysteries(book));
  await tab('Chapters');
  await arrive(recap);
});

it('leads to the first screen of a tab that is open already', async () => {
  const { arrive } = await open(recap);
  await tab('Chapters');
  await arrive(paths.chapters(book));
});

it('forgets a card that was closed with the way back', async () => {
  const { go, arrive } = await open(paths.cards(book));
  await go(card);
  await back('Cards');
  await arrive(paths.cards(book));
  await tab('Mysteries');
  await tab('Cards');
  await arrive(paths.cards(book));
});

it('shows the way back to the recap on every screen that a link opened', async () => {
  const { go, arrive } = await open(recap);
  for (const address of [card, paths.ask(book), paths.notes(book), paths.settings()]) {
    await go(address);
    await back('Recap');
    await arrive(recap);
  }
});

it('shows the way back beside the list of a wide screen too', async () => {
  isWide = true;
  const { go, arrive } = await open(recap);
  await go(card);
  await back('Recap');
  await arrive(recap);
});
