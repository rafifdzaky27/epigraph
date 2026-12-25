import { fixtureCardId, fixtureIds, tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { useStatus } from '../../data';
import { paths, patterns } from '../../routes';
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

it('asks for no pictures when the daily limit is used up', async () => {
  const spent = tinyNovelStatus();
  spent.pictures.used = spent.pictures.limit;
  vi.mocked(useStatus).mockReturnValue(spent);
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Generate image' }));
  expect(screen.getByText(/You have used today's images/)).toBeInTheDocument();
  expect(screen.queryByText('AI generated')).not.toBeInTheDocument();
});
