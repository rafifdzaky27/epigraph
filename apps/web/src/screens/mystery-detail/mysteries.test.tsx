import {
  allOrds,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../App';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths } from '../../routes';

const { book } = fixtureIds;
const lamp = fixtureMysteryId(LAMP_MYSTERY);

const open = (address: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
};
const mysteries = () => [...fixtureStore.rows().mystery.values()];
const lampRow = () => fixtureStore.rows().mystery.get(lamp);
const confirmDelete = () =>
  userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  // The phone layout: no query of a wider one matches.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds() })));
});

describe('mysteries', () => {
  it('adds a mystery and opens it', async () => {
    const before = mysteries().length;
    const router = open(`${paths.mysteries(book)}?new=1`);
    await userEvent.type(await screen.findByLabelText('Question'), 'Who rang the bell?');
    await click('Add mystery');
    expect(mysteries()).toHaveLength(before + 1);
    expect(await screen.findByRole('heading', { level: 1, name: 'Who rang the bell?' })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/\/mysteries\/.+/);
  });

  it('accepts a suggested answer and opens the mystery again', async () => {
    open(paths.mysteryDetail(book, lamp));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, mark as solved' }));
    expect(lampRow()?.status).toBe('solved');
    expect(screen.getByRole('heading', { name: 'Answer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /theory/ })).not.toBeInTheDocument();
    await click('Open it again');
    expect(lampRow()?.status).toBe('open');
    expect(screen.getByRole('heading', { name: 'Clues so far' })).toBeInTheDocument();
  });

  it('rejects a suggested answer, then takes a clue and a theory', async () => {
    open(paths.mysteryDetail(book, lamp));
    await userEvent.click(await screen.findByRole('button', { name: 'No' }));
    expect(lampRow()?.answers).toHaveLength(0);

    const clues = lampRow()?.clues.length ?? 0;
    await click('Add clue');
    await userEvent.type(screen.getByLabelText('What did you notice?'), 'The oil was fresh.');
    await click('Save clue');
    expect(lampRow()?.clues).toHaveLength(clues + 1);
    await click(/^Delete your clue/);
    await confirmDelete();
    expect(lampRow()?.clues).toHaveLength(clues);

    await click('Write a theory');
    await userEvent.type(screen.getByLabelText('Your theory'), 'Someone came back.');
    await click('Save theory');
    expect(lampRow()?.theory).toBe('Someone came back.');
    expect(screen.getByRole('button', { name: 'Edit theory' })).toHaveFocus();
  });

  it('deletes only after a confirmation', async () => {
    const router = open(paths.mysteryDetail(book, lamp));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await click('Keep');
    expect(lampRow()).toBeDefined();
    await click('Delete');
    await confirmDelete();
    expect(lampRow()).toBeUndefined();
    expect(router.state.location.pathname).toBe(paths.mysteries(book));
  });

  it('does not show a mystery of an unticked chapter', async () => {
    fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
    open(paths.mysteryDetail(book, lamp));
    expect(await screen.findByText('This mystery is not available.')).toBeInTheDocument();
  });
});
