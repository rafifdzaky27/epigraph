import type { Book, Chapter, Question } from '@epigraph/shared';
import { fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Ask } from './Ask';
import { placeOf, unsentOf } from './storage';

const { book, user } = fixtureIds;
const place = placeOf(user, book);
const read = [0, 1, 2, 3, 4, 5];

const open = (address: string = paths.ask(book)) =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: patterns.ask, element: <Ask /> }], {
        initialEntries: [address],
      })}
    />,
  );

const setTicked = (chapter: string, ticked: boolean) =>
  act(() =>
    fixtureStore.dispatch({
      type: ticked ? 'read.tick' : 'read.untick',
      payload: { bookId: book, chapterIds: [chapter] },
    }),
  );

const field = () => screen.getByRole('textbox', { name: /Ask about anything up to/ });

beforeEach(() => {
  localStorage.clear();
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows a sent question at once and then the answer in place of the waiting state', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await userEvent.type(field(), 'Who lit the lamp?{Enter}');
  expect(screen.getByRole('heading', { name: 'Who lit the lamp?' })).toBeInTheDocument();
  expect(screen.getByText(/Looking through your chapters/)).toBeInTheDocument();
  expect(field()).toHaveValue('');
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByText(/This has not been revealed as of/)).toBeInTheDocument();
  expect(screen.queryByText(/Looking through your chapters/)).not.toBeInTheDocument();
});

it('is one conversation for the whole series, and says in which book a question was asked', () => {
  const rows = rowsFrom(tinyNovelRows({ read }));
  const here = rows.book.get(book) as Book;
  rows.book.set(book, { ...here, seriesId: 'series', seriesNumber: 1 });
  rows.book.set('second', { ...here, id: 'second', title: 'Second', seriesId: 'series', seriesNumber: 2 });
  rows.book.set('other', { ...here, id: 'other', title: 'Other', seriesId: 'another', seriesNumber: 1 });
  const first = [...rows.chapter.values()].find((chapter) => chapter.read) as Chapter;
  rows.chapter.set('later', { ...first, id: 'later', bookId: 'second', kind: 'chapter', number: 4 });
  const [known] = rows.question.values();
  for (const bookId of ['second', 'other']) {
    rows.question.set(bookId, { ...(known as Question), id: bookId, bookId, text: `Asked in ${bookId}?` });
  }
  fixtureStore.reset(rows);
  open();
  expect(screen.getByText('Answers use Book 1 up to Chapter 5 and Book 2')).toBeInTheDocument();
  const asked = screen.getByRole('heading', { name: 'Asked in second?' }).closest('article');
  expect(asked).toHaveTextContent('Asked in Book 2');
  expect(screen.getAllByText(/^Asked in Book/)).toHaveLength(1);
  expect(screen.queryByText('Asked in other?')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Ask about anything you have read' })).toBeInTheDocument();
});

it('keeps typed text when the screen is left and opened again', async () => {
  const first = open();
  await userEvent.type(field(), 'Half a question');
  first.unmount();
  open();
  expect(field()).toHaveValue('Half a question');
});

it('puts a question from the address behind the text that waits in the field', async () => {
  const first = open();
  await userEvent.type(field(), 'Half a question.');
  first.unmount();
  open(paths.ask(book, 'Where is the quay?'));
  expect(field()).toHaveValue('Half a question. Where is the quay?');
});

it('fills the field from the address without sending', () => {
  open(paths.ask(book, 'Where is the quay?'));
  expect(field()).toHaveValue('Where is the quay?');
  expect(screen.queryByRole('heading', { name: 'Where is the quay?' })).not.toBeInTheDocument();
});

it('keeps a question that could not be sent, and can move it back into the field', async () => {
  vi.spyOn(fixtureStore, 'ask').mockImplementation(() => {
    throw new Error('offline');
  });
  open();
  await userEvent.type(field(), 'Will this arrive?{Enter}');
  expect(await screen.findByText('This question was not sent.')).toBeInTheDocument();
  expect(unsentOf(place).map((entry) => entry.text)).toEqual(['Will this arrive?']);
  expect(localStorage.getItem(`epigraph.ask.unsent.${place}`)).toContain('Will this arrive?');
  await userEvent.click(screen.getByRole('button', { name: 'Edit question' }));
  expect(field()).toHaveValue('Will this arrive?');
  expect(unsentOf(place)).toEqual([]);
});

it('offers to save a not revealed answer as a mystery, then to open it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await userEvent.type(field(), 'What is under the pier?{Enter}');
  await act(() => vi.advanceTimersByTimeAsync(1500));
  await userEvent.click(screen.getByRole('button', { name: 'Save as mystery' }));
  expect(screen.getByRole('button', { name: 'Open mystery' })).toBeInTheDocument();
});

it('has no question field while nothing is ticked', () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  open();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open chapters' })).toBeInTheDocument();
});

it('hides a suggested question while a chapter it was made from is not ticked', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  const suggestion = screen.getAllByRole('button').find((button) => button.textContent?.endsWith('?'));
  const text = suggestion?.textContent ?? '';
  expect(text).not.toBe('');
  await userEvent.click(suggestion as HTMLElement);
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByRole('heading', { name: text })).toBeInTheDocument();
  const chapter = fixtureIds.chapter(read.length - 1);
  setTicked(chapter, false);
  expect(screen.queryByText(text)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'A suggested question' })).toBeInTheDocument();
  setTicked(chapter, true);
  expect(screen.getByRole('heading', { name: text })).toBeInTheDocument();
});

it("keeps showing the reader's own question after a chapter is unticked", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await userEvent.type(field(), 'My own words?{Enter}');
  await act(() => vi.advanceTimersByTimeAsync(1500));
  setTicked(fixtureIds.chapter(read.length - 1), false);
  expect(screen.getByRole('heading', { name: 'My own words?' })).toBeInTheDocument();
});

it('keeps offering the suggestions that were not asked yet', async () => {
  const rows = rowsFrom(tinyNovelRows({ read }));
  const latest = [...rows.recap.values()].find(
    (row) => row.chapterId === fixtureIds.chapter(read.length - 1),
  );
  if (!latest?.body) throw new Error('The fixture has no recap there');
  const suggestedQuestions = ['Who rows the boat?', 'Where is the quay?'];
  rows.recap.set(latest.id, { ...latest, body: { ...latest.body, suggestedQuestions } });
  fixtureStore.reset(rows);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  const suggestions = () =>
    within(screen.getByRole('region', { name: 'Suggested questions' }))
      .getAllByRole('button')
      .map((button) => button.textContent);
  const before = suggestions();
  await userEvent.click(screen.getByRole('button', { name: before[0] as string }));
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(suggestions()).toEqual(before.slice(1));
});
