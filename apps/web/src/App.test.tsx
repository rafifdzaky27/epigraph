import {
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it } from 'vitest';
import { routes } from './App';
import { paths, patterns, type ScreenName } from './routes';

const { book } = fixtureIds;
const addresses: Record<ScreenName, string> = {
  library: paths.library(),
  addBook: paths.addBook(),
  bookHome: paths.bookHome(book),
  reader: paths.reader(book),
  chapters: paths.chapters(book),
  chapterRecap: paths.chapterRecap(book, fixtureIds.chapter(1)),
  ask: paths.ask(book, 'Who is it?'),
  storySoFar: paths.storySoFar(book),
  cards: paths.cards(book),
  cardDetail: paths.cardDetail(book, fixtureCardId('Tessa Venn')),
  imagePicker: paths.imagePicker(book, { cardId: fixtureCardId('Tessa Venn') }),
  relationshipMap: paths.relationshipMap(book),
  mysteries: paths.mysteries(book),
  mysteryDetail: paths.mysteryDetail(book, fixtureMysteryId(LAMP_MYSTERY)),
  notes: paths.notes(book),
  settings: paths.settings(),
};

it.each(Object.keys(patterns) as ScreenName[])('opens the %s screen', async (name) => {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [addresses[name]] })} />);
  expect(await screen.findByRole('main')).toBeInTheDocument();
});
