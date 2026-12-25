import { newId } from '@epigraph/shared';
import { fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths } from '../../routes';
import { Library } from './Library';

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
