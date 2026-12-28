import type { PictureRequest } from '@epigraph/shared';
import { fixtureCardId, fixtureIds, tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { useStatus } from '../../data';
import { fixtureStore } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { FanArt } from './FanArt';
import { ImagePicker } from './ImagePicker';

vi.mock('../../data', async (original) => {
  const data = await original<typeof import('../../data')>();
  return { ...data, useStatus: vi.fn(data.useStatus) };
});

const card = fixtureCardId('Tessa Venn');

const open = () => {
  const router = createMemoryRouter(
    [
      { path: patterns.imagePicker, element: <ImagePicker /> },
      { path: patterns.cardDetail, element: <p>Card detail</p> },
    ],
    { initialEntries: [paths.imagePicker(fixtureIds.book, { cardId: card })] },
  );
  render(<RouterProvider router={router} />);
  return router;
};

it('keeps a hidden picture blurred and without credit until the reader confirms', async () => {
  open();
  expect(await screen.findAllByRole('button', { name: 'Hidden picture. May contain spoilers' })).toHaveLength(
    3,
  );
  expect(screen.getAllByRole('link', { name: 'Source' })).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(screen.getAllByRole('button', { name: 'Hidden picture. May contain spoilers' })).toHaveLength(3);

  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(await screen.findAllByRole('button', { name: 'Hidden picture. May contain spoilers' })).toHaveLength(
    2,
  );
  expect(screen.getAllByRole('link', { name: 'Source' })).toHaveLength(2);
});

it('makes four options and saves only after one is chosen', async () => {
  const router = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Generate image' }));
  expect(await screen.findAllByText('AI generated')).toHaveLength(4);
  const save = screen.getByRole('button', { name: 'Use this picture' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getAllByRole('button', { name: 'A figure at the water' })[0] as HTMLElement);
  fireEvent.click(save);
  await screen.findByText('Card detail');
  expect(router.state.location.pathname).toBe(paths.cardDetail(fixtureIds.book, card));
});

it('refuses a link that is not a web address', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Paste image link' }));
  fireEvent.change(screen.getByLabelText('Image link'), { target: { value: 'not a link' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('http');
});

it('forgets the found pictures when a chapter is unticked in another window', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Generate image' }));
  expect(await screen.findAllByText('AI generated')).toHaveLength(4);
  act(() =>
    fixtureStore.dispatch({
      type: 'read.untick',
      payload: { bookId: fixtureIds.book, chapterIds: [fixtureIds.chapter(9)] },
    }),
  );
  await waitFor(() => expect(screen.queryByText('AI generated')).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: 'Generate image' })).toBeInTheDocument();
});

const withQuota = (used: number, limit = 20) => {
  const status = tinyNovelStatus();
  status.pictures = { used, limit, resetsAt: new Date(Date.now() + 3_600_000).toISOString() };
  vi.mocked(useStatus).mockReturnValue(status);
};

it('says how many pictures are left next to the button', async () => {
  withQuota(5);
  open();
  expect(await screen.findByRole('button', { name: 'Generate image' })).toBeEnabled();
  expect(screen.getByText(/60 of 80 generated pictures left\. All are back at/)).toBeInTheDocument();
});

it('offers no new pictures when the limit is used up, and says why', async () => {
  withQuota(20);
  open();
  expect(await screen.findByRole('button', { name: 'Generate image' })).toBeDisabled();
  expect(screen.getByText(/No generated pictures left\. You get 80 more by/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Paste image link' })).toBeEnabled();
});

it('says what the search does, for how long, and when it is not worth waiting', () => {
  vi.useFakeTimers({ now: new Date('2026-01-01T10:00:10Z') });
  const search = { state: 'running', createdAt: '2026-01-01T10:00:00Z', candidates: [] };
  const nothing = () => undefined;
  render(
    <FanArt
      search={search as unknown as PictureRequest}
      problem={null}
      offline={false}
      name="Tessa Venn"
      onChoose={nothing}
      onReview={nothing}
      onSearchAgain={nothing}
    />,
  );
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent(
    'checking every picture for spoilers. This takes about half a minute.10 s',
  );
  act(() => void vi.advanceTimersByTime(80_000));
  expect(status).toHaveTextContent('You can leave this page.');
  expect(status).toHaveTextContent('1 min 30 s');
  vi.useRealTimers();
});
