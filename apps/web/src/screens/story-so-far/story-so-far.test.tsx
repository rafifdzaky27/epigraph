import type { Book, BookStory } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  tinyNovelRows,
  tinyNovelStatus,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { useStatus } from '../../data';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { BookHome } from '../book-home/BookHome';
import { StorySoFar } from './StorySoFar';

vi.mock('../../data', async (original) => {
  const data = await original<typeof import('../../data')>();
  return { ...data, useStatus: vi.fn(data.useStatus) };
});

const HERE = fixtureIds.book;
const storyOf = (name: string, writtenBy: BookStory['writtenBy'] = 'ai'): BookStory => ({
  writtenBy,
  upTo: 'Chapter 7',
  deps: [`${name}-chapter`],
  parts: [
    { title: `${name} begins`, text: `Tessa Venn arrives in ${name}.` },
    { title: `${name} ends`, text: `The lamp is out in ${name}.` },
  ],
  people: [{ cardId: fixtureCardId('Tessa Venn'), text: `She waits in ${name}.` }],
});

/** The fixture novel as book 3, with other books of its series on the shelf. */
const shelf = (
  upTo: number,
  others: { id: string; number: number | null; story: BookStory | null; read?: number }[],
) => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(upTo) }));
  const book = rows.book.get(HERE) as Book;
  const seriesId = book.seriesId ?? 'series';
  rows.book.set(HERE, { ...book, seriesId, seriesNumber: 3 });
  for (const { id, number, story, read = 10 } of others) {
    rows.book.set(id, {
      ...book,
      id,
      title: id,
      seriesId,
      seriesNumber: number,
      story,
      chaptersRead: read,
      chaptersTotal: 10,
    });
  }
  fixtureStore.reset(rows);
};

const open = (path: string) =>
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          { path: patterns.storySoFar, element: <StorySoFar /> },
          { path: patterns.bookHome, element: <BookHome /> },
          { path: '*', element: <p>Other screen</p> },
        ],
        { initialEntries: [path] },
      )}
    />,
  );

beforeEach(() => vi.mocked(useStatus).mockReset());

it('opens the book just before this one and folds the older ones, in reading order', async () => {
  shelf(1, [
    { id: 'Novella', number: 2.5, story: storyOf('Novella') },
    { id: 'Fourth', number: 4, story: storyOf('Fourth') },
    { id: 'Second', number: 2, story: storyOf('Second') },
    { id: 'First', number: 1, story: storyOf('First') },
    { id: 'Untold', number: 2.7, story: null },
  ]);
  open(paths.storySoFar(HERE));
  expect(screen.getByRole('heading', { name: 'Book 2.5: Novella' })).toBeInTheDocument();
  expect(screen.getByText(/The lamp is out in Novella/)).toBeInTheDocument();
  expect(screen.queryByText(/Fourth/)).toBeNull();
  expect(screen.queryByText(/The lamp is out in First/)).toBeNull();
  const folded = screen.getAllByRole('button', { name: /^Book / });
  expect(folded.map(({ textContent }) => textContent)).toEqual(['Book 1: First', 'Book 2: Second']);
  await userEvent.click(folded[0] as HTMLElement);
  expect(screen.getByText(/The lamp is out in First/)).toBeInTheDocument();
  // The places of an older book are old news.
  const people = screen.getByRole('heading', { name: 'Where everyone is at the end' }).closest('section');
  expect(within(people as HTMLElement).getByRole('link', { name: /Tessa Venn/ })).toHaveTextContent(
    'She waits in Novella.',
  );
  expect(screen.queryByText('She waits in First.')).toBeNull();
});

it('says how far the reader came in a book that is not finished', () => {
  shelf(1, [{ id: 'First', number: 1, story: storyOf('First'), read: 7 }]);
  open(paths.storySoFar(HERE));
  expect(screen.getByText('You have read it up to Chapter 7.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Where everyone is' })).toBeInTheDocument();
});

it('says that the whole story is still to come only while it is', () => {
  const status = (targetId: string) =>
    ({
      ...tinyNovelStatus(),
      jobs: [{ id: 'job', kind: 'recap', state: 'queued', targetId }],
    }) as unknown as ReturnType<typeof useStatus>;
  shelf(1, [{ id: 'First', number: 1, story: storyOf('First', 'recaps') }]);
  vi.mocked(useStatus).mockReturnValue(status('First'));
  const { unmount } = open(paths.storySoFar(HERE));
  expect(screen.getByText(/These are the last chapters\. The whole story is/)).toBeInTheDocument();
  unmount();
  vi.mocked(useStatus).mockReturnValue(status('Second'));
  open(paths.storySoFar(HERE));
  expect(screen.queryByText(/The whole story is/)).toBeNull();
  expect(screen.getByText(/The lamp is out in First/)).toBeInTheDocument();
});

it('explains the empty page, and leaves out a person whose card is not there', () => {
  shelf(1, []);
  const { unmount } = open(paths.storySoFar(HERE));
  expect(screen.getByText('There is nothing to tell yet.')).toBeInTheDocument();
  unmount();
  const story = { ...storyOf('First'), people: [{ cardId: 'gone', text: 'He is away.' }] };
  shelf(1, [{ id: 'First', number: 1, story }]);
  open(paths.storySoFar(HERE));
  expect(screen.queryByText('He is away.')).toBeNull();
  expect(screen.queryByRole('heading', { name: /Where everyone is/ })).toBeNull();
});

it('stands on Home while the book begins, and is one link after that', async () => {
  const others = [
    { id: 'First', number: 1, story: storyOf('First') },
    { id: 'Second', number: 2, story: storyOf('Second') },
  ];
  shelf(0, others);
  const { unmount } = open(paths.bookHome(HERE));
  expect(screen.getByRole('heading', { name: 'The story so far' })).toBeInTheDocument();
  expect(screen.getByText('The end of Second')).toBeInTheDocument();
  expect(screen.getByText(/The lamp is out in Second/)).toBeInTheDocument();
  expect(screen.queryByText(/in First/)).toBeNull();
  await userEvent.click(screen.getByRole('link', { name: 'Read what happened before this book' }));
  expect(screen.getByRole('heading', { name: 'Book 2: Second' })).toBeInTheDocument();
  unmount();

  shelf(5, others);
  open(paths.bookHome(HERE));
  expect(screen.queryByRole('heading', { name: 'The story so far' })).toBeNull();
  expect(screen.getByRole('link', { name: 'What happened before this book' })).toBeInTheDocument();
});

it('is there before the first chapter of the new book is read', () => {
  shelf(-1, [{ id: 'First', number: 1, story: storyOf('First') }]);
  open(paths.bookHome(HERE));
  expect(screen.getByRole('heading', { name: 'The story so far' })).toBeInTheDocument();
});
