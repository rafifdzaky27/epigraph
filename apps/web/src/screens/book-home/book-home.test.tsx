import type { Chapter } from '@epigraph/shared';
import { allOrds, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { BookHome } from './BookHome';
import { chapterInSentence, positionLabel } from './position';

const rowsAt = (upTo: number) => rowsFrom(tinyNovelRows({ read: allOrds(upTo) }));

const open = () => {
  const router = createMemoryRouter(
    [
      { path: patterns.bookHome, element: <BookHome /> },
      { path: '*', element: <p>Other screen</p> },
    ],
    { initialEntries: [paths.bookHome(fixtureIds.book)] },
  );
  render(<RouterProvider router={router} />);
  return router;
};

const chapterAt = (ord: number) => fixtureStore.rows().chapter.get(fixtureIds.chapter(ord)) as Chapter;

beforeEach(() => fixtureStore.reset(rowsAt(9)));

it('ticks the next chapter and moves on to the one after it', async () => {
  open();
  expect(screen.getByText('Chapter 8 of 12')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Mark Chapter 9 as read' }));
  expect(chapterAt(10).read).toBe(true);
  expect(screen.getByText('Chapter 9 of 12')).toBeInTheDocument();
});

it('offers only the first chapter when nothing is read', () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  open();
  expect(screen.getByText('Nothing read yet')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Mark the Prologue as read' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
});

const suggestReading = () => {
  const rows = rowsAt(5);
  const id = fixtureIds.recap(99);
  rows.position.set(id, {
    id,
    bookId: fixtureIds.book,
    chapterId: fixtureIds.chapter(8),
    percentage: 0.5,
    device: null,
    at: '2026-01-09T20:00:00.000Z',
    dismissed: false,
  });
  fixtureStore.reset(rows);
};

it('ticks what another reading app suggests, but not the chapter it is still in', async () => {
  suggestReading();
  open();
  expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Update' }));
  expect([6, 7, 8].map((ord) => chapterAt(ord).read)).toEqual([true, true, false]);
});

it('ticks nothing when the suggestion is refused', async () => {
  suggestReading();
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(chapterAt(6).read).toBe(false);
  expect(screen.getByRole('button', { name: 'Mark Chapter 6 as read' })).toBeInTheDocument();
});

it('says that a chapter is being summarised and links to the last finished recap', () => {
  const rows = rowsAt(9);
  rows.recap.delete(fixtureIds.recap(9));
  const chapter = rows.chapter.get(fixtureIds.chapter(9)) as Chapter;
  rows.chapter.set(chapter.id, { ...chapter, recapState: 'running' });
  fixtureStore.reset(rows);
  open();
  expect(screen.getByRole('status')).toHaveTextContent('Chapter 8 is being summarised.');
  expect(screen.getByRole('link', { name: 'Read the Chapter 7 recap' })).toHaveAttribute(
    'href',
    paths.chapterRecap(fixtureIds.book, fixtureIds.chapter(8)),
  );
});

it('sends a question and opens Ask', async () => {
  const router = open();
  await userEvent.type(screen.getByRole('textbox'), 'Who lights the lamp?{Enter}');
  expect(await screen.findByText('Other screen')).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(paths.ask(fixtureIds.book));
  expect([...fixtureStore.rows().question.values()].map(({ text }) => text)).toContain(
    'Who lights the lamp?',
  );
});

it('changes the picture at once and never links to the page of a hidden one', async () => {
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Change picture' }));
  const sheet = within(screen.getByRole('dialog', { name: 'Change picture' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Map of the bay' }));
  expect(fixtureStore.rows().book.get(fixtureIds.book)?.hero?.imageId).toBe(fixtureIds.image('map'));
  expect(sheet.getByText('Map of the bay, in use')).toBeInTheDocument();

  const sources = sheet.getAllByRole('link', { name: 'Source' }).map((link) => link.getAttribute('href'));
  expect(sources).toEqual(['https://example.com/art/keeper']);
  await userEvent.click(sheet.getByRole('button', { name: /Hidden picture/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(fixtureStore.rows().book.get(fixtureIds.book)?.hero?.imageId).toBe(fixtureIds.image('map'));
});

it('names positions without a total where the book has none', () => {
  const chapters = [...rowsAt(0).chapter.values()];
  const [first] = chapters;
  if (!first) throw new Error('The fixture has no chapters');
  expect(positionLabel(chapters)).toBe('Prologue');
  expect(chapterInSentence(first)).toBe('the Prologue');
});
