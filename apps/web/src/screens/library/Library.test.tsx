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
