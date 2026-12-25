import type { ServerStatus } from '@epigraph/shared';
import { tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { Settings } from './Settings';

let status: ServerStatus = tinyNovelStatus();
vi.mock('../../data', async (original) => ({
  ...(await original<typeof import('../../data')>()),
  useStatus: () => status,
}));

beforeEach(() => {
  status = tinyNovelStatus();
});

const open = () =>
  render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Settings /> }])} />);

it('asks before it shows unread titles, and keeps them hidden on the safe answer', () => {
  open();
  const toggle = screen.getByRole('switch', { name: 'Show unread chapter titles' });
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(toggle).toHaveAttribute('aria-checked', 'true');
});

it('shows a new reading app key once and forgets it when the dialog closes', async () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make a key' }));
  expect(await screen.findByText('example-only')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText('example-only')).not.toBeInTheDocument();
});

it('explains how to log in again without asking for credentials', () => {
  status.ai.state = 'login_required';
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Log in again' }));
  expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
  expect(document.querySelector('input[type="password"]')).toBeNull();
  expect(screen.getByText('They start again after you log in')).toBeInTheDocument();
});

it('shows the usage and the reset time of a reached limit', () => {
  status.ai = {
    ...status.ai,
    state: 'usage_limit',
    resetsAt: '2026-01-01T23:00:00.000Z',
    windows: [{ name: 'session', used: 1, resetsAt: '2026-01-01T23:00:00.000Z' }],
  };
  open();
  expect(screen.getByText('100%')).toBeInTheDocument();
  expect(screen.getByText(/Limit reached\. Resets at/)).toBeInTheDocument();
});
