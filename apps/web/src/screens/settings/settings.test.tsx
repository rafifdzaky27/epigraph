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

it('says why recaps wait while questions still work', () => {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  status.ai = {
    ...status.ai,
    state: 'ok',
    resetsAt: null,
    windows: [{ name: 'session', used: 0.85, resetsAt }],
  };
  open();
  expect(screen.getByText(/Recaps wait, so that Ask still works\. Resets at/)).toBeInTheDocument();
});

it('shows how many pictures can still be made, and gives the number 0 its place', () => {
  status.pictures = { used: 3, limit: 15, resetsAt: new Date(Date.now() + 3_600_000).toISOString() };
  open();
  expect(screen.getByText(/12 of 60 used today\. Resets at/)).toBeInTheDocument();
  expect(screen.getByText('48 left')).toBeInTheDocument();
  // A bare 0 would stand in the row itself, without the style of a value.
  expect(screen.getByText('0').className).not.toBe(
    screen.getByText('Waiting jobs').closest('div')?.parentElement?.className,
  );
});
