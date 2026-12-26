import { newId } from '@epigraph/shared';
import { allOrds, fixtureCardId, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Portrait } from '../../ui';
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
  const search = screen.getByRole('searchbox', { name: 'Search cards and recaps' });
  await userEvent.type(search, 'zzzz');
  expect(screen.getByText('No card for "zzzz" yet.')).toBeInTheDocument();
  const ask = screen.getByRole('link', { name: 'Ask about "zzzz"' });
  expect(ask).toHaveAttribute('href', paths.ask(book, 'Who or what is "zzzz"?'));
  await userEvent.clear(search);
  expect(screen.getByRole('link', { name: new RegExp(first.name) })).toBeInTheDocument();
});

it('says that a search looks at one kind only, and offers the others', async () => {
  show(paths.cards(book));
  const person = cardsNow().find((card) => card.kind === 'character');
  if (!person) throw new Error('no fixture character');
  await userEvent.click(screen.getByRole('radio', { name: 'Places' }));
  const search = screen.getByRole('searchbox', { name: 'Search cards and recaps' });
  await userEvent.type(search, person.name);
  expect(screen.getByText(new RegExp(`No card for "${person.name}" in Places`))).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Search all kinds' }));
  expect(screen.getByRole('link', { name: new RegExp(`^${person.name}`) })).toBeInTheDocument();
  await userEvent.clear(search);
});

it('shows the letter when a picture cannot be loaded', () => {
  const { container } = render(<Portrait name="Orsana" imageUrl="/img/gone" />);
  fireEvent.error(container.querySelector('img') as HTMLImageElement);
  expect(screen.getByText('O')).toBeInTheDocument();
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

it('lists what each chapter added, the newest first and the old ones on demand', async () => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(9) }));
  const card = [...rows.card.values()].find((row) => row.facts.length > 0);
  const [fact] = card?.facts ?? [];
  if (!card || !fact) throw new Error('no fixture card with a fact');
  const facts = [1, 2, 3, 4, 5].map((ord) => ({
    ...fact,
    id: `fact-${ord}`,
    chapterId: fixtureIds.chapter(ord),
    text: `Added by ${ord}`,
  }));
  rows.card.set(card.id, { ...card, facts });
  fixtureStore.reset(rows);
  show(paths.cardDetail(book, card.id));
  const shown = () => screen.getAllByText(/^Added by/).map((row) => row.textContent);
  expect(shown()).toEqual(['Added by 5', 'Added by 4', 'Added by 3']);
  await userEvent.click(screen.getByRole('button', { name: '2 earlier chapters' }));
  expect(shown()).toEqual([5, 4, 3, 2, 1].map((ord) => `Added by ${ord}`));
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

it('shows the scenes of a character, six at first, and opens one', async () => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(9) }));
  const map = rows.image.get(fixtureIds.image('map'));
  const recap = [...rows.recap.values()].find((row) => row.chapterId === fixtureIds.chapter(8));
  if (!map || !recap?.body) throw new Error('no fixture picture');
  const scenes = Array.from({ length: 8 }, (_, index) => ({
    type: 'picture' as const,
    id: newId(),
    imageId: newId(),
    caption: `Corvin at pier ${index + 1}`,
    cardId: null,
  }));
  for (const { imageId } of scenes) rows.image.set(imageId, { ...map, id: imageId });
  rows.recap.set(recap.id, { ...recap, body: { ...recap.body, blocks: [...recap.body.blocks, ...scenes] } });
  fixtureStore.reset(rows);
  show(paths.cardDetail(book, fixtureCardId('Corvin Hale')));
  expect(screen.getAllByRole('button', { name: /^Open picture: Corvin at pier/ })).toHaveLength(6);
  await userEvent.click(screen.getByRole('button', { name: 'Show all 8 scenes' }));
  await userEvent.click(screen.getByRole('button', { name: 'Open picture: Corvin at pier 8' }));
  expect(screen.getByRole('button', { name: 'Use as main picture' })).toBeInTheDocument();
});
