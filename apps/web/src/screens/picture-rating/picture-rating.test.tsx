import { fixtureCardId, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { useImage } from '../../data';
import { PictureRating, RedrawLine } from './PictureRating';

const imageId = fixtureIds.image('tessa');
const target = { type: 'card', cardId: fixtureCardId('Tessa Venn') } as const;

const Rated = () => {
  const image = useImage(imageId);
  if (!image) return null;
  const props = { image, bookId: fixtureIds.book, target };
  return (
    <>
      <PictureRating {...props} kind="character" />
      <RedrawLine {...props} />
      <output>{JSON.stringify(image.rating)}</output>
    </>
  );
};

const button = (name: string) => screen.getByRole('button', { name });
const rating = () => JSON.parse(screen.getByRole('status').textContent ?? 'null');

it('likes with one tap, and asks what is wrong before it dislikes', async () => {
  render(<Rated />, { wrapper: MemoryRouter });
  fireEvent.click(await screen.findByRole('button', { name: 'Like this picture' }));
  expect(button('Like this picture')).toHaveAttribute('aria-pressed', 'true');
  expect(rating()).toEqual({ liked: true, faults: [], note: null, redraw: null });

  fireEvent.click(button('Dislike this picture'));
  // A card has no moment that could be the wrong one.
  expect(screen.queryByRole('checkbox', { name: 'Wrong moment' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Clothes or things' }));
  fireEvent.change(screen.getByLabelText('How should it be?'), { target: { value: ' A grey coat ' } });
  fireEvent.click(button('Only save my answer'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(rating()).toEqual({ liked: false, faults: ['clothes'], note: 'A grey coat', redraw: null });
  expect(button('Like this picture')).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(button('Dislike this picture'));
  expect(rating()).toBeNull();
});
