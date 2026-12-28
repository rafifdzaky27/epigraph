import { type Card, type Image, newId } from '@epigraph/shared';
import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { routes } from '../../App';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { selectCardPictures } from '../../data/select';
import { paths } from '../../routes';

const card = fixtureCardId('Tessa Venn');

/** A main picture, a hidden one and two more. */
beforeEach(() => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(9) }));
  const [sample] = [...rows.image.values()].filter((image) => !image.blurOnly);
  const images = [false, true, false, false].map(
    (blurOnly): Image => ({ ...(sample as Image), id: newId(), blurOnly }),
  );
  for (const image of images) rows.image.set(image.id, image);
  rows.card.set(card, {
    ...(rows.card.get(card) as Card),
    heroImageId: images[0]?.id ?? null,
    images: images.map(({ id }) => ({ imageId: id, role: 'gallery' })),
  });
  fixtureStore.reset(rows);
});

it('goes through all clear pictures of a card and leaves the hidden ones out', async () => {
  const pictures = selectCardPictures(fixtureStore.rows(), card);
  expect(pictures.length).toBeGreaterThanOrEqual(3);
  expect(pictures.filter(({ image }) => image.blurOnly)).toEqual([]);

  const router = createMemoryRouter(routes, {
    initialEntries: [paths.cardDetail(fixtureIds.book, card)],
  });
  render(<RouterProvider router={router} />);
  await userEvent.click(await screen.findByRole('button', { name: 'View full screen' }));
  const viewer = within(screen.getByRole('dialog'));
  const total = pictures.length;
  expect(viewer.getByRole('status')).toHaveTextContent(`1 of ${total}`);
  expect(viewer.getByRole('button', { name: 'Previous picture' })).toBeDisabled();
  // The main picture cannot become the main picture.
  expect(viewer.queryByRole('button', { name: 'Use as main picture' })).toBeNull();

  await userEvent.click(viewer.getByRole('button', { name: 'Next picture' }));
  expect(viewer.getByRole('status')).toHaveTextContent(`2 of ${total}`);
  expect(viewer.getByRole('button', { name: 'Use as main picture' })).toBeInTheDocument();
  await userEvent.keyboard('{ArrowLeft}');
  expect(viewer.getByRole('status')).toHaveTextContent(`1 of ${total}`);
  await userEvent.keyboard('{ArrowRight>9/}');
  expect(viewer.getByRole('status')).toHaveTextContent(`${total} of ${total}`);
  expect(viewer.getByRole('button', { name: 'Next picture' })).toBeDisabled();
});
