import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, screen, within } from '@testing-library/react';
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
    const search = screen.getByRole('searchbox', { name: 'Search cards' });
    await userEvent.type(search, 'tessa{Enter}');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tessa Venn' }));
    await userEvent.clear(search);
    expect(screen.getAllByRole('checkbox')[0]).toBe(screen.getByRole('checkbox', { name: 'Tessa Venn' }));
    expect(screen.getByRole('checkbox', { name: 'Tessa Venn' })).toBeChecked();
    await click('Add mystery');
    expect(mysteries()).toHaveLength(before + 1);
    expect(mysteries().find(({ question }) => question === 'Who rang the bell?')?.cardIds).toEqual([
      fixtureCardId('Tessa Venn'),
    ]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Who rang the bell?' })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/\/mysteries\/.+/);
  });

  it('keeps suggested answers behind one row of the list', async () => {
    open(paths.mysteries(book));
    const row = await screen.findByRole('button', { name: '1 may be solved' });
    expect(screen.queryByText(LAMP_MYSTERY)).not.toBeInTheDocument();
    await userEvent.click(row);
    expect(
      screen.getByRole('link', { name: new RegExp(`^${LAMP_MYSTERY.replace('?', '')}`) }),
    ).toHaveAttribute('href', paths.mysteryDetail(book, lamp));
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

  describe('while the reader is writing', () => {
    /** The last chapter before an answer is suggested. */
    const before = allOrds(9).findLast((ord) => {
      const rows = rowsFrom(tinyNovelRows({ read: allOrds(ord) }));
      return rows.mystery.get(lamp)?.answers.length === 0;
    }) as number;
    const tickUpTo = (ord: number) =>
      act(() => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(ord) }))));
    const solveElsewhere = () =>
      act(() =>
        fixtureStore.dispatch({
          type: 'mystery.set_status',
          payload: { mysteryId: lamp, status: 'solved', answer: 'Found elsewhere' },
        }),
      );
    beforeEach(() => {
      localStorage.clear();
      tickUpTo(before);
    });

    it('shows a suggested answer above an open clue, and takes the clues away after saving', async () => {
      open(paths.mysteryDetail(book, lamp));
      await userEvent.click(await screen.findByRole('button', { name: 'Add clue' }));
      const box = screen.getByLabelText('What did you notice?');
      tickUpTo(before + 1);
      const answer = screen.getByRole('heading', { name: 'Suggested answer' });
      expect(answer.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(box).toHaveFocus();
      await userEvent.type(box, 'The oil was fresh.');
      await click('Save clue');
      expect(lampRow()?.clues.at(-1)?.text).toBe('The oil was fresh.');
      expect(screen.queryByRole('heading', { name: 'Clues so far' })).not.toBeInTheDocument();
    });

    it('keeps the form for a solved mystery open when an answer is suggested', async () => {
      open(paths.mysteryDetail(book, lamp));
      await userEvent.click(await screen.findByRole('button', { name: 'Mark as solved' }));
      const box = screen.getByLabelText('Answer (optional)');
      await userEvent.type(box, 'It was the keeper');
      tickUpTo(before + 1);
      expect(box).toBeInTheDocument();
      expect(box).toHaveValue('It was the keeper');
      await click('Mark as solved');
      expect(lampRow()).toMatchObject({ status: 'solved', readerAnswer: 'It was the keeper' });
    });

    it('keeps a theory open when the mystery is solved on another device', async () => {
      open(paths.mysteryDetail(book, lamp));
      await userEvent.click(await screen.findByRole('button', { name: 'Write a theory' }));
      const box = screen.getByLabelText('Your theory');
      await userEvent.type(box, 'Someone came back');
      solveElsewhere();
      expect(box).toBeInTheDocument();
      await click('Save theory');
      expect(lampRow()?.theory).toBe('Someone came back');
      expect(screen.queryByRole('button', { name: /theory/ })).not.toBeInTheDocument();
    });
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
