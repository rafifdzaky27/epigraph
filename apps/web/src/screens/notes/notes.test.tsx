import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../App';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths } from '../../routes';

const { book } = fixtureIds;

const open = (address: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
};
const notes = () => [...fixtureStore.rows().note.values()];

beforeEach(() => {
  // The phone layout: no query of a wider one matches.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds() })));
});

describe('notes', () => {
  it('writes, edits, finds and deletes a note about a card', async () => {
    const card = fixtureCardId('Tessa Venn');
    const router = open(`${paths.notes(book)}?target=card:${card}`);
    await userEvent.type(await screen.findByLabelText('Your note'), '  Watch the gloves.  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(notes()).toMatchObject([{ targetType: 'card', targetId: card, text: 'Watch the gloves.' }]);
    expect(router.state.location.search).toBe('');

    await userEvent.type(await screen.findByRole('searchbox'), 'nothing like it');
    expect(screen.getByText('No note matches “nothing like it”.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));

    await userEvent.click(screen.getByRole('button', { name: 'Watch the gloves.' }));
    await userEvent.type(screen.getByLabelText('Your note'), ' Again.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(notes()[0]?.text).toBe('Watch the gloves. Again.');

    await userEvent.click(await screen.findByRole('button', { name: 'Watch the gloves. Again.' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete note' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(notes()).toHaveLength(0);
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
  });

  it('keeps a note readable when its target is no longer ticked', async () => {
    fixtureStore.dispatch({
      type: 'note.add',
      payload: {
        noteId: '019b0000-00ff-7000-8000-000000000001',
        bookId: book,
        targetType: 'card',
        targetId: '019b0000-00ff-7000-8000-000000000002',
        text: 'About someone hidden',
      },
    });
    open(paths.notes(book));
    expect(await screen.findByText('About someone hidden')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /hidden/i })).not.toBeInTheDocument();
  });
});
