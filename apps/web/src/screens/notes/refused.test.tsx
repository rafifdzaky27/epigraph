import { fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { routes } from '../../App';
import { useRefusedTexts } from '../../data';
import { paths } from '../../routes';

vi.mock('../../data', async (original) => {
  const data = await original<typeof import('../../data')>();
  return { ...data, useRefusedTexts: vi.fn(data.useRefusedTexts) };
});

const TEXT = 'The keeper never left the rock.';
const forget = vi.fn(async () => undefined);
const refuse = () =>
  vi.mocked(useRefusedTexts).mockReturnValue({
    texts: [{ id: 'op-1', kind: 'theory', text: TEXT, writtenAt: '2026-03-01T10:00:00.000Z' }],
    forget,
  });

const open = (address: string) =>
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [address] })} />);

it.each([
  ['Notes', paths.notes(fixtureIds.book)],
  ['a new note', `${paths.notes(fixtureIds.book)}?new=1`],
  ['Settings', paths.settings()],
])('shows a refused text in %s, copies it, and forgets it only after a question', async (_, address) => {
  refuse();
  forget.mockClear();
  const user = userEvent.setup();
  open(address);
  expect(await screen.findByText(TEXT)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(await screen.findByText('Copied.')).toBeInTheDocument();
  expect(await navigator.clipboard.readText()).toBe(TEXT);

  await user.click(screen.getByRole('button', { name: 'Discard' }));
  expect(forget).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));
  expect(forget).toHaveBeenCalledWith('op-1');
});

it.each([paths.library(), paths.chapters(fixtureIds.book)])('leads to it from %s', async (address) => {
  refuse();
  open(address);
  await screen.findByText(/could not be saved/);
  expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute('href', paths.settings());
});
