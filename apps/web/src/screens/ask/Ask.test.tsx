import { fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Ask } from './Ask';
import { unsentOf } from './storage';

const { book } = fixtureIds;
const read = [0, 1, 2, 3, 4, 5];

const open = (address: string = paths.ask(book)) =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: patterns.ask, element: <Ask /> }], {
        initialEntries: [address],
      })}
    />,
  );

const field = () => screen.getByRole('textbox', { name: /Ask about anything up to/ });

beforeEach(() => {
  localStorage.clear();
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows a sent question at once and then the answer in place of the waiting state', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await userEvent.type(field(), 'Who lit the lamp?{Enter}');
  expect(screen.getByRole('heading', { name: 'Who lit the lamp?' })).toBeInTheDocument();
  expect(screen.getByText(/Looking through your chapters/)).toBeInTheDocument();
  expect(field()).toHaveValue('');
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByText(/This has not been revealed as of/)).toBeInTheDocument();
  expect(screen.queryByText(/Looking through your chapters/)).not.toBeInTheDocument();
});

it('keeps typed text when the screen is left and opened again', async () => {
  const first = open();
  await userEvent.type(field(), 'Half a question');
  first.unmount();
  open();
  expect(field()).toHaveValue('Half a question');
});

it('fills the field from the address without sending', () => {
  open(paths.ask(book, 'Where is the quay?'));
  expect(field()).toHaveValue('Where is the quay?');
  expect(screen.queryByRole('heading', { name: 'Where is the quay?' })).not.toBeInTheDocument();
});

it('keeps a question that could not be sent, and can move it back into the field', async () => {
  vi.spyOn(fixtureStore, 'ask').mockImplementation(() => {
    throw new Error('offline');
  });
  open();
  await userEvent.type(field(), 'Will this arrive?{Enter}');
  expect(await screen.findByText('This question was not sent.')).toBeInTheDocument();
  expect(unsentOf(book).map((entry) => entry.text)).toEqual(['Will this arrive?']);
  expect(localStorage.getItem(`epigraph.ask.unsent.${book}`)).toContain('Will this arrive?');
  await userEvent.click(screen.getByRole('button', { name: 'Edit question' }));
  expect(field()).toHaveValue('Will this arrive?');
  expect(unsentOf(book)).toEqual([]);
});

it('offers to save a not revealed answer as a mystery, then to open it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await userEvent.type(field(), 'What is under the pier?{Enter}');
  await act(() => vi.advanceTimersByTimeAsync(1500));
  await userEvent.click(screen.getByRole('button', { name: 'Save as mystery' }));
  expect(screen.getByRole('button', { name: 'Open mystery' })).toBeInTheDocument();
});

it('has no question field while nothing is ticked', () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  open();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open chapters' })).toBeInTheDocument();
});
