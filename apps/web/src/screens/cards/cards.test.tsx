import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import CardDetail from '../card-detail';
import Cards from '.';

const book = fixtureIds.book;
const ticked = (upTo: number) => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(upTo) })));
const cardsNow = () => [...fixtureStore.rows().card.values()];

const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={patterns.cards} element={<Cards />} />
        <Route path={patterns.cardDetail} element={<CardDetail />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => ticked(9));

it('finds a card by name and says when there is none', async () => {
  show(paths.cards(book));
  const [first] = cardsNow();
  if (!first) throw new Error('no fixture card');
  const search = screen.getByRole('searchbox', { name: 'Search cards' });
  await userEvent.type(search, 'zzzz');
  expect(screen.getByText('No card for "zzzz" yet.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.getByRole('link', { name: new RegExp(first.name) })).toBeInTheDocument();
});

it('shows a picture or a letter with the name, and leaves the text to the card', () => {
  show(paths.cards(book));
  for (const card of cardsNow()) {
    expect(screen.getByRole('link', { name: new RegExp(`^${card.name}`) })).toBeInTheDocument();
    expect(screen.queryByText(card.summary)).toBeNull();
  }
});

it('shows nothing of a card whose chapters are not ticked', () => {
  const [card] = cardsNow();
  if (!card) throw new Error('no fixture card');
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  show(paths.cardDetail(book, card.id));
  expect(screen.getByText('This card is not available.')).toBeInTheDocument();
  expect(screen.queryByText(card.name)).toBeNull();
});

it('lists what each chapter added, the newest first', () => {
  const card = cardsNow().find((row) => new Set(row.facts.map((fact) => fact.chapterId)).size > 1);
  if (!card) throw new Error('no fixture card with two chapters');
  show(paths.cardDetail(book, card.id));
  const main = within(screen.getByRole('main'));
  const shown = card.facts.map((fact) => main.getByText(fact.text));
  const [oldest, newest] = [shown[0], shown.at(-1)];
  if (!oldest || !newest) throw new Error('no facts');
  expect(newest.compareDocumentPosition(oldest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('saves only the fields the reader changed and can go back to the book', async () => {
  const id = fixtureCardId(cardsNow()[0]?.name ?? '');
  const before = fixtureStore.rows().card.get(id);
  show(paths.cardDetail(book, id));
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const summary = screen.getByRole('textbox', { name: 'Summary' });
  await userEvent.clear(summary);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Write something here.')).toBeInTheDocument();
  await userEvent.type(summary, 'My own words');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  const after = fixtureStore.rows().card.get(id);
  expect(after?.summary).toBe('My own words');
  expect(after?.edited).toEqual({ name: false, aliases: false, summary: true });
  expect(after?.name).toBe(before?.name);
  expect(screen.getByText('Edited by you. AI will not overwrite this.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await userEvent.click(screen.getByRole('button', { name: 'Use the summary from the book' }));
  expect(fixtureStore.rows().card.get(id)?.edited.summary).toBe(false);
});

it('adds a note to the card', async () => {
  const [card] = cardsNow();
  if (!card) throw new Error('no fixture card');
  show(paths.cardDetail(book, card.id));
  await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Watch this one');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('button', { name: 'Watch this one' })).toBeInTheDocument();
});

it('asks before it fetches a picture that may be a spoiler', async () => {
  show(paths.cardDetail(book, fixtureCardId('Tessa Venn')));
  const hidden = () => screen.getByRole('button', { name: /May contain spoilers/ });
  await userEvent.click(hidden());
  await userEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(screen.queryByText('Getting the picture')).toBeNull();
  await userEvent.click(hidden());
  await userEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getByText('Getting the picture')).toBeInTheDocument();
});
