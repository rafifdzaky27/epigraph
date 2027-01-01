import { newId } from '@epigraph/shared';
import { fixtureIds, tinyNovelRows, tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { useConnection, useStatus } from '../../data';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths } from '../../routes';
import { Library } from './Library';

vi.mock('../../data', async (original) => {
  const data = await original<typeof import('../../data')>();
  return { ...data, useStatus: vi.fn(data.useStatus), useConnection: vi.fn(data.useConnection) };
});

const open = () =>
  render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Library /> }])} />);

it('opens a book and offers to add one when there is none', () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  const view = open();
  expect(screen.getByText('Not started')).toBeInTheDocument();
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
    paths.bookHome(fixtureIds.book),
  );
  view.unmount();

  fixtureStore.reset(rowsFrom([]));
  open();
  expect(screen.getByText('No books yet.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Add book' })).toHaveAttribute('href', paths.addBook());
});

it('puts the book opened last in front and turns the others', () => {
  const rows = tinyNovelRows({ read: [] });
  const first = rows.find((row) => row.type === 'book');
  if (first?.type !== 'book') throw new Error('The fixture has no book');
  const other = (title: string, chaptersRead: number) => {
    const id = newId();
    return { ...first, id, data: { ...first.data, id, title, chaptersRead } };
  };
  const reading = other('Being Read', 2);
  const waiting = other('Not Started Yet', 0);
  localStorage.setItem('epigraph:last-book', fixtureIds.book);
  fixtureStore.reset(rowsFrom([waiting, reading, ...rows]));
  open();
  const names = screen.getAllByRole('listitem').map((item) => item.textContent);
  expect(names[0]).toContain(first.data.title);
  expect(names[1]).toContain('Being Read');
  expect(names[2]).toContain('Not Started Yet');
  expect(names[3]).toContain('Add book');
  expect(screen.getByRole('link', { name: /^Not Started Yet, .*Not started$/ })).toBeInTheDocument();
});

it('shows the photo of a spine, and else the title on the colours of the cover', () => {
  const rows = tinyNovelRows({ read: [] });
  const first = rows.find((row) => row.type === 'book');
  if (first?.type !== 'book') throw new Error('The fixture has no book');
  const other = (title: string, more: Partial<typeof first.data>) => {
    const id = newId();
    return { ...first, id, data: { ...first.data, id, title, chaptersRead: 0, ...more } };
  };
  const spine = { files: { blur: 's1', thumb: 's1', screen: 's1', original: 's1' }, width: 90, height: 640 };
  localStorage.setItem('epigraph:last-book', fixtureIds.book);
  fixtureStore.reset(
    rowsFrom([
      ...rows,
      other('With Photo', { spine }),
      other('With Cover', {}),
      other('With Nothing', { cover: null }),
    ]),
  );
  open();
  const shown = (title: string) => {
    const link = screen.getByRole('link', { name: new RegExp(`^${title}, .*Not started$`) });
    return {
      pictures: link.querySelectorAll('img').length,
      hasTitle: link.textContent?.startsWith(title + title),
    };
  };
  expect(shown('With Photo')).toEqual({ pictures: 1, hasTitle: false });
  expect(shown('With Cover')).toEqual({ pictures: 1, hasTitle: true });
  expect(shown('With Nothing')).toEqual({ pictures: 0, hasTitle: true });
});

it('warns about the backup and the login of the server, but not from an old copy', () => {
  const connection = { state: 'online', storage: 'device' } as ReturnType<typeof useConnection>;
  const inDays = (days: number) => new Date(Date.now() + days * 24 * 3_600_000).toISOString();
  const status = tinyNovelStatus();
  status.ai.loginExpiresAt = inDays(5);
  status.backup = { state: 'late', lastAt: inDays(-2) };
  vi.mocked(useStatus).mockReturnValue(status);
  vi.mocked(useConnection).mockReturnValue(connection);
  const view = open();
  expect(screen.getByText(/Claude login ends by/)).toBeInTheDocument();
  expect(screen.getByText(/nightly backup has not worked since/)).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Open settings' })).toHaveLength(2);
  view.unmount();
  vi.mocked(useConnection).mockReturnValue({ ...connection, state: 'offline' });
  open();
  expect(screen.queryByText(/login ends|nightly backup/)).toBeNull();
});
