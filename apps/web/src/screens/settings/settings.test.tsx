import { MANY_PICTURES, type ServerStatus } from '@epigraph/shared';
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

it('changes which pictures are shown', () => {
  open();
  expect(screen.getByRole('radio', { name: /All pictures/ })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /Without AI drawings/ }));
  expect(screen.getByRole('radio', { name: /Without AI drawings/ })).toBeChecked();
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

it('says when the limits were read, and that waiting work uses the end of the week', () => {
  const hours = (count: number) => new Date(Date.now() + count * 3_600_000).toISOString();
  const windows = [{ name: 'week' as const, used: 0.85, resetsAt: hours(30) }];
  status.ai = { ...status.ai, state: 'ok', resetsAt: null, windows, checkedAt: hours(0) };
  status.own = { used: 0.3, limit: 0.2, resetsAt: hours(30) };
  const { unmount } = open();
  expect(screen.getByText(/Read from Claude at/)).toBeInTheDocument();
  expect(screen.getByText(/waiting work runs now/)).toBeInTheDocument();
  unmount();
  status.own = { ...status.own, resetsAt: hours(40) };
  open();
  expect(screen.getByText(/older recaps wait until/)).toBeInTheDocument();
});

it('says that the image service refuses, instead of a count that looks fine', () => {
  const later = new Date(Date.now() + 1_800_000).toISOString();
  status.pictures = { used: 1, limit: 20, resetsAt: later, refusedUntil: later };
  open();
  expect(screen.getByText(/takes no more right now\. Next try at/)).toBeInTheDocument();
  expect(screen.getByText('0 left')).toBeInTheDocument();
});

it('shows how many pictures can still be made, and gives the number 0 its place', () => {
  status.pictures = { used: 3, limit: 15, resetsAt: new Date(Date.now() + 3_600_000).toISOString() };
  open();
  expect(screen.getByText(/12 of 60 used in 24 hours\. All are back at/)).toBeInTheDocument();
  expect(screen.getByText('48 left')).toBeInTheDocument();
  // A bare 0 would stand in the row itself, without the style of a value.
  expect(screen.getByText('0').className).not.toBe(
    screen.getByText('Waiting jobs').closest('div')?.parentElement?.className,
  );
});

it('says that many pictures come in parts, and nothing when only a few wait', () => {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  status.ai = {
    ...status.ai,
    state: 'ok',
    resetsAt: null,
    windows: [{ name: 'session', used: 0.52, resetsAt }],
  };
  const waiting = (count: number): ServerStatus['jobs'] =>
    Array.from({ length: count }, (_, n) => ({
      id: `01900000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`,
      kind: 'recap_pictures',
      state: 'paused',
      bookId: null,
      chapterId: null,
      targetId: null,
      attempts: 0,
      error: null,
      resumesAt: resetsAt,
      createdAt: resetsAt,
    }));
  status.jobs = waiting(MANY_PICTURES);
  const { unmount } = open();
  expect(screen.queryByText(/Pictures come in parts/)).toBeNull();
  unmount();
  status.jobs = waiting(MANY_PICTURES + 1);
  open();
  expect(
    screen.getByText(/Pictures come in parts, so that some is left for you\. Resets at/),
  ).toBeInTheDocument();
});

it('says that drawings wait from the share that the server uses', () => {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  const windows = [{ name: 'session' as const, used: 0.9, resetsAt }];
  const painter = { name: 'Codex', state: 'ok' as const, resetsAt: null, checkedAt: resetsAt, windows };
  const show = (drawsUntil?: number) => {
    status.pictures = { used: 0, limit: 15, resetsAt, painter: { ...painter, drawsUntil } };
    const { unmount } = open();
    const isHeld = screen.queryByText(/Drawings wait, so that some is left for you/) !== null;
    unmount();
    return isHeld;
  };
  expect([show(), show(0.97)]).toEqual([true, false]);
});

it('shows the limits of the service that draws apart from those of Claude', () => {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  const painter = { name: 'Codex', state: 'ok' as const, resetsAt: null, checkedAt: resetsAt };
  const windows = [
    { name: 'session' as const, used: 0.97, resetsAt },
    { name: 'week' as const, used: 0.03, resetsAt },
  ];
  status.pictures = { used: 0, limit: 20, resetsAt, painter: { ...painter, windows } };
  const { unmount } = open();
  expect(screen.getByRole('heading', { name: 'Codex' })).toBeInTheDocument();
  expect(screen.getByText('97%')).toBeInTheDocument();
  expect(screen.getByText(/Drawings wait, so that some is left for you\. Resets at/)).toBeInTheDocument();
  // The count of the free service would say nothing true here.
  expect(screen.queryByText('Generated pictures')).toBeNull();
  unmount();
  status.pictures = { ...status.pictures, painter: { ...painter, state: 'login_required', windows: [] } };
  open();
  expect(screen.getByText(/Codex needs a login on the server/)).toBeInTheDocument();
});

const inDays = (days: number) => new Date(Date.now() + days * 24 * 3_600_000).toISOString();

it('warns before the login ends, while there is time to log in again', () => {
  status.ai.loginExpiresAt = inDays(12);
  const { unmount } = open();
  expect(screen.queryByRole('button', { name: 'Log in again' })).toBeNull();
  unmount();
  status.ai.loginExpiresAt = inDays(9);
  open();
  expect(screen.getByText(/login ends by .*, maybe a few days earlier/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Log in again' }));
  expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
});

it('says whether the backup works', () => {
  const { unmount } = open();
  expect(screen.queryByText('Backup')).toBeNull();
  unmount();
  status.backup = { state: 'ok', lastAt: inDays(-0.5) };
  const working = open();
  expect(screen.getByText('Works')).toBeInTheDocument();
  working.unmount();
  status.backup = { state: 'late', lastAt: inDays(-3) };
  const late = open();
  expect(screen.getByText(/nightly backup has not worked since/)).toBeInTheDocument();
  late.unmount();
  status.backup = { state: 'untested', lastAt: inDays(-0.5) };
  open();
  expect(screen.getByText(/weekly test of the backup did not work/)).toBeInTheDocument();
});
