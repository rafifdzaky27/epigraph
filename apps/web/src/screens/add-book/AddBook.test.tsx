import { ApiError, type BookDraft, type DraftChapter } from '@epigraph/shared';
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
  confirm: vi.fn(),
  series: vi.fn(async () => []),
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

  await user.click(screen.getByRole('button', { name: 'Save, read up to Chapter 2' }));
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
  expect(screen.getByText('Step 4 of 4')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save, read up to Chapter 2' }));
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
