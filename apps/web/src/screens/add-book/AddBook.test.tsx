import {
  ApiError,
  type BookDraft,
  type DraftChapter,
  type SeriesInLibrary,
  type SuggestedSeries,
} from '@epigraph/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { BookImport } from '../../data';
import { paths, patterns } from '../../routes';
import { AddBook } from './AddBook';

const books = vi.hoisted(() => ({
  upload: vi.fn(),
  loadDraft: vi.fn(),
  discard: vi.fn(),
  remove: vi.fn(),
  confirm: vi.fn(),
  usage: vi.fn(),
  series: vi.fn(async (): Promise<SeriesInLibrary[]> => []),
  findSeries: vi.fn(async (): Promise<SuggestedSeries | null> => null),
  changeSeries: vi.fn(),
}));
vi.mock('../../data', async (original) => ({
  ...(await original<typeof import('../../data')>()),
  useBookImport: (): BookImport => books,
}));

const chapter = (ord: number, title: string | null): DraftChapter => ({
  id: `c${ord}`,
  ord,
  kind: 'chapter',
  number: ord + 1,
  title,
  titleHidden: title === null,
  part: null,
  partTitle: null,
  partTitleHidden: false,
  words: 100,
  included: true,
});

const draft = (titles: (string | null)[]): BookDraft => ({
  id: 'b1',
  title: 'Gull Rock',
  author: null,
  cover: null,
  suggestedSeries: null,
  chapters: titles.map((title, ord) => chapter(ord, title)),
  services: { text: 'Claude', pictures: 'Codex' },
  estimates: {
    modes: [
      { mode: 'low', text: 0.1, pictures: 0.1 },
      { mode: 'medium', text: 0.21, pictures: 0.4 },
      { mode: 'high', text: 0.3, pictures: 1.25 },
    ],
    recapsOfText: 0.5,
    session: { text: 0.105, pictures: 0.15 },
  },
});

const open = (address = paths.addBook()) =>
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          { path: patterns.addBook, element: <AddBook /> },
          { path: patterns.bookHome, element: <p>Book home</p> },
        ],
        { initialEntries: [address] },
      )}
    />,
  );

const sendFile = async (user: ReturnType<typeof userEvent.setup>) =>
  user.upload(screen.getByTestId('epub'), new File(['x'], 'gull.epub', { type: 'application/epub+zip' }));

it('leads from the file to the library with titles only for ticked chapters', async () => {
  const user = userEvent.setup();
  books.upload.mockResolvedValue(draft([null, null, null]));
  books.loadDraft.mockImplementation(async (_id: string, read: number[] = []) =>
    draft(
      ['Low Water', 'Slackwater', 'Three Knocks'].map((title, ord) => (read.includes(ord) ? title : null)),
    ),
  );
  open();
  await sendFile(user);
  await user.click(await screen.findByRole('button', { name: 'Yes, continue' }));
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('button', { name: 'I have not started yet' })).toBeInTheDocument();

  await user.click(screen.getByRole('checkbox', { name: 'Chapter 2, read' }));
  expect(await screen.findByText('Slackwater')).toBeInTheDocument();
  expect(screen.queryByText('Three Knocks')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Continue, read up to Chapter 2' }));
  expect(screen.getByRole('radio', { name: /Medium/ })).toBeChecked();
  // Two of three equal chapters: 0.67 sessions of Claude for recaps, 1.8 of Codex for drawings.
  expect(
    screen.getByText('Your 2 chapters: recaps within 5 hours, all pictures in 10 to 15.'),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      'Whole book: about 2.0 sessions of Claude (21% of a week) and about 2.7 sessions of Codex (40% of a week).',
    ),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: /Low/ }));
  await user.click(screen.getByRole('button', { name: 'Add this book' }));
  expect(books.confirm).toHaveBeenCalledWith(
    'b1',
    expect.objectContaining({ readChapterIds: ['c0', 'c1'], series: { kind: 'none' }, corrections: [] }),
  );
  expect(await screen.findByText('Book home')).toBeInTheDocument();
});

it('says why a locked file cannot be added', async () => {
  const user = userEvent.setup();
  books.upload.mockRejectedValue(new ApiError('epub_drm'));
  open();
  await sendFile(user);
  expect(await screen.findByText(/locked by DRM/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument();
});

it('goes on where the reader was after the page was loaded again, and forgets the choices once saved', async () => {
  localStorage.clear();
  books.confirm.mockClear();
  const answer = async (_id: string, read: number[] = []) =>
    draft(['The Salt Stair', 'Slackwater', 'Three Knocks'].map((t, ord) => (read.includes(ord) ? t : null)));
  books.loadDraft.mockImplementation(answer);
  const address = `${paths.addBook()}?draft=b1`;
  const first = open(address);
  await userEvent.click(await screen.findByRole('button', { name: 'Correct the chapters' }));
  await userEvent.click(screen.getByRole('checkbox', { name: /Chapter 3/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.click(screen.getByRole('button', { name: 'Yes, continue' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Chapter 2, read' }));
  first.unmount();

  open(address);
  expect(await screen.findByText('Slackwater')).toBeInTheDocument();
  expect(screen.getByText('Step 4 of 5')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Continue, read up to Chapter 2' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add this book' }));
  expect(books.confirm).toHaveBeenCalledWith(
    'b1',
    expect.objectContaining({
      readChapterIds: ['c0', 'c1'],
      corrections: [{ chapterId: 'c2', included: false }],
    }),
  );
  expect(await screen.findByText('Book home')).toBeInTheDocument();
  expect(localStorage).toHaveLength(0);
});

it('calls a file by what it is', async () => {
  const user = userEvent.setup({ applyAccept: false });
  books.upload.mockRejectedValue(new ApiError('epub_invalid'));
  open();
  await user.upload(screen.getByTestId('epub'), new File(['Shopping list'], 'list.txt'));
  expect(await screen.findByText('This is not an EPUB file.')).toBeInTheDocument();
  await user.upload(
    screen.getByTestId('epub'),
    new File(['PK..mimetypeapplication/epub+zip..'], 'torn.epub'),
  );
  expect(await screen.findByText('This file is damaged and cannot be read.')).toBeInTheDocument();
});

it('goes back step by step, and the book that waits can be continued or removed', async () => {
  localStorage.clear();
  books.discard.mockResolvedValue(undefined);
  books.loadDraft.mockResolvedValue(draft([null, null]));
  open(`${paths.addBook()}?draft=b1`);
  const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
  await press('Yes, continue');
  await press('Continue');
  expect(screen.getByText('Step 4 of 5')).toBeInTheDocument();
  await press('Back');
  expect(screen.getByText('Step 3 of 5')).toBeInTheDocument();
  await press('Back');
  expect(screen.getByRole('button', { name: 'Yes, continue' })).toBeInTheDocument();
  await press('Back');
  expect(screen.getByText('Step 1 of 5')).toBeInTheDocument();
  expect(screen.getByText('You have not finished adding Gull Rock.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', paths.addBook('b1'));
  await press('Remove');
  expect(books.discard).toHaveBeenCalledWith('b1');
  expect(screen.queryByText(/not finished adding/)).toBeNull();
  expect(localStorage).toHaveLength(0);
});
