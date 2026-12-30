import type { Chapter } from '@epigraph/shared';
import { allOrds, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { saveLocalPlace, useBookImport, useRefusedTexts } from '../../data';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Ask } from '../ask/Ask';
import { BookHome } from './BookHome';
import { chapterInSentence, positionLabel } from './position';

const rowsAt = (upTo: number) => rowsFrom(tinyNovelRows({ read: allOrds(upTo) }));

const open = () => {
  const router = createMemoryRouter(
    [
      { path: patterns.bookHome, element: <BookHome /> },
      { path: '*', element: <p>Other screen</p> },
    ],
    { initialEntries: [paths.bookHome(fixtureIds.book)] },
  );
  return render(<RouterProvider router={router} />);
};

const chapterAt = (ord: number) => fixtureStore.rows().chapter.get(fixtureIds.chapter(ord)) as Chapter;

vi.mock('../../data', async (original) => {
  const data = await original<typeof import('../../data')>();
  return {
    ...data,
    useRefusedTexts: vi.fn(data.useRefusedTexts),
    useBookImport: vi.fn(data.useBookImport),
  };
});

beforeEach(() => {
  localStorage.clear();
  fixtureStore.reset(rowsAt(9));
});

it('ticks the next chapter and moves on to the one after it', async () => {
  open();
  expect(screen.getByText('Chapter 8 of 12')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Mark Chapter 9 as read' }));
  expect(chapterAt(10).read).toBe(true);
  expect(screen.getByText('Chapter 9 of 12')).toBeInTheDocument();
});

const readButton = () => screen.getByRole('link', { name: /reading|Read again/ });

it('offers the book itself when nothing is read, and the chapters to someone who began elsewhere', () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [] })));
  open();
  expect(screen.getByText('Not started yet')).toBeInTheDocument();
  expect(readButton()).toHaveTextContent('Start reading');
  expect(readButton()).toHaveAttribute('href', paths.reader(fixtureIds.book));
  expect(screen.getByRole('link', { name: 'I have already read some of it' })).toHaveAttribute(
    'href',
    paths.chapters(fixtureIds.book),
  );
  expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('What you will find here');
});

it('names the page where the reader stopped, until a later chapter is ticked', async () => {
  open();
  expect(readButton()).toHaveTextContent('Continue readingChapter 9');
  const at = new Date().toISOString();
  saveLocalPlace(fixtureIds.book, {
    chapterId: fixtureIds.chapter(10),
    offset: 5,
    share: 0.6,
    page: 1812,
    at,
  });
  cleanup();
  open();
  expect(readButton()).toHaveTextContent('Chapter 9, page 1,812');
  // Two chapters more on paper, so the page says nothing about where the reader is now.
  await userEvent.click(screen.getByRole('button', { name: 'Mark Chapter 9 as read' }));
  const later = { ...chapterAt(11), read: true, readAt: new Date(Date.now() + 60_000).toISOString() };
  const rows = fixtureStore.rows();
  rows.chapter.set(later.id, later);
  fixtureStore.reset(rows);
  cleanup();
  open();
  expect(readButton()).not.toHaveTextContent('page');
});

it('offers a finished book from its beginning', () => {
  const rows = rowsAt(15);
  for (const chapter of rows.chapter.values()) rows.chapter.set(chapter.id, { ...chapter, read: true });
  fixtureStore.reset(rows);
  open();
  expect(screen.getByText('You have read all 12 chapters')).toBeInTheDocument();
  expect(readButton()).toHaveTextContent('Read againFrom the Prologue');
  expect(readButton()).toHaveAttribute('href', paths.reader(fixtureIds.book, fixtureIds.chapter(0)));
  expect(screen.getByRole('link', { name: 'Ask about anything in the book' })).toBeInTheDocument();
});

const suggestReading = () => {
  const rows = rowsAt(5);
  const id = fixtureIds.recap(99);
  rows.position.set(id, {
    id,
    bookId: fixtureIds.book,
    chapterId: fixtureIds.chapter(8),
    percentage: 0.5,
    device: null,
    at: '2026-01-09T20:00:00.000Z',
    dismissed: false,
  });
  fixtureStore.reset(rows);
};

it('ticks what another reading app suggests, but not the chapter it is still in', async () => {
  suggestReading();
  open();
  expect(screen.queryByRole('button', { name: /^Mark Chapter/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Mark as read' }));
  expect([6, 7, 8].map((ord) => chapterAt(ord).read)).toEqual([true, true, false]);
  // The chapter that is open there is not finished, so Home names it instead of ticking it.
  expect(screen.getByText('Reading Chapter 7 in Readest')).toBeInTheDocument();
});

it('ticks nothing when the suggestion is refused', async () => {
  suggestReading();
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(chapterAt(6).read).toBe(false);
  expect(screen.getByRole('button', { name: 'Mark Chapter 6 as read' })).toBeInTheDocument();
});

it('says that a chapter is being summarised and links to the last finished recap', () => {
  const rows = rowsAt(9);
  rows.recap.delete(fixtureIds.recap(9));
  const chapter = rows.chapter.get(fixtureIds.chapter(9)) as Chapter;
  rows.chapter.set(chapter.id, { ...chapter, recapState: 'running' });
  fixtureStore.reset(rows);
  open();
  expect(screen.getByRole('status')).toHaveTextContent('Chapter 8 is being summarised.');
  expect(screen.getByRole('link', { name: 'Read the Chapter 7 recap' })).toHaveAttribute(
    'href',
    paths.chapterRecap(fixtureIds.book, fixtureIds.chapter(8)),
  );
});

it('opens Ask with the field focused, and keeps what is typed while Ask loads', async () => {
  localStorage.clear();
  const router = createMemoryRouter(
    [
      { path: patterns.bookHome, element: <BookHome /> },
      {
        path: patterns.ask,
        lazy: async () => {
          await new Promise((done) => setTimeout(done, 60));
          return { Component: Ask };
        },
      },
    ],
    { initialEntries: [paths.bookHome(fixtureIds.book)] },
  );
  render(<RouterProvider router={router} />);
  expect(screen.queryByRole('textbox')).toBeNull();
  // Safari opens the keyboard only for a focus that happens inside the tap itself.
  fireEvent.click(screen.getByRole('link', { name: 'Ask about anything up to Chapter 8' }));
  expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
  await userEvent.keyboard('Who');
  const field = await screen.findByRole('textbox', { name: /^Ask about anything/ });
  expect(field).toHaveFocus();
  await userEvent.keyboard(' lit it?');
  expect(field).toHaveValue('Who lit it?');
  expect(document.querySelectorAll('input')).toHaveLength(1);
});

it('makes the letters of a title smaller by the lines it needs, not by its length', () => {
  let lines = { base: 1, long: 1 };
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ lineHeight: '40px' } as CSSStyleDeclaration);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return 40 * (this.dataset.size ? lines.long : lines.base);
  });
  const size = () => {
    window.dispatchEvent(new Event('resize'));
    return document.querySelector<HTMLElement>('h1')?.dataset.size;
  };
  open();
  expect(size()).toBeUndefined();
  lines = { base: 2, long: 2 };
  expect(size()).toBe('long');
  lines = { base: 3, long: 3 };
  expect(size()).toBe('longest');
  vi.restoreAllMocks();
});

it('changes the picture at once and never links to the page of a hidden one', async () => {
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Change picture' }));
  const sheet = within(screen.getByRole('dialog', { name: 'Change picture' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Map of the bay' }));
  expect(fixtureStore.rows().book.get(fixtureIds.book)?.hero?.imageId).toBe(fixtureIds.image('map'));
  expect(sheet.getByText('Map of the bay, in use')).toBeInTheDocument();

  const sources = sheet.getAllByRole('link', { name: 'Source' }).map((link) => link.getAttribute('href'));
  expect(sources).toEqual(['https://example.com/art/keeper']);
  await userEvent.click(sheet.getByRole('button', { name: /Hidden picture/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(fixtureStore.rows().book.get(fixtureIds.book)?.hero?.imageId).toBe(fixtureIds.image('map'));
});

it('names positions without a total where the book has none', () => {
  const chapters = [...rowsAt(0).chapter.values()];
  const [first] = chapters;
  if (!first) throw new Error('The fixture has no chapters');
  expect(positionLabel(chapters)).toBe('Prologue');
  expect(chapterInSentence(first)).toBe('the Prologue');
});

it('says when something the reader wrote was not saved, and is silent otherwise', () => {
  const { unmount } = open();
  expect(screen.queryByText(/could not be saved/)).toBeNull();
  unmount();
  vi.mocked(useRefusedTexts).mockReturnValue({
    texts: [{ id: 'refused', kind: 'note', text: 'My note', writtenAt: '2026-01-05T09:00:00.000Z' }],
    forget: async () => undefined,
  } as ReturnType<typeof useRefusedTexts>);
  open();
  expect(screen.getByText(/could not be saved/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute('href', paths.settings());
  vi.mocked(useRefusedTexts).mockReset();
});

it('names the chapter of each paragraph and links it to its recap', () => {
  open();
  const previously = within(
    screen.getByRole('heading', { name: 'Previously on' }).closest('section') as HTMLElement,
  );
  const chapters = { 'Interlude 1': 7, 'Chapter 7': 8, 'Chapter 8': 9 };
  for (const [name, ord] of Object.entries(chapters)) {
    expect(previously.getByRole('link', { name })).toHaveAttribute(
      'href',
      paths.chapterRecap(fixtureIds.book, fixtureIds.chapter(ord)),
    );
  }
});

it('shows people first in Who is who, and none of them again under Updated cards', () => {
  const rows = rowsAt(9);
  const recap = [...rows.recap.values()].find(({ chapterId }) => chapterId === fixtureIds.chapter(9));
  const cards = [...rows.card.values()];
  const person = cards.find(({ kind }) => kind === 'character');
  const thing = cards.find(({ kind }) => kind !== 'character');
  if (!recap?.body || !person || !thing) throw new Error('The fixture lacks a person or a thing');
  rows.recap.set(recap.id, { ...recap, body: { ...recap.body, cardIds: [thing.id, person.id] } });
  // Words are no news, so the other cards must be something else.
  for (const card of cards) if (card.kind === 'term') rows.card.set(card.id, { ...card, kind: 'object' });
  fixtureStore.reset(rows);
  open();
  const linksOf = (title: RegExp) =>
    within(screen.getByRole('heading', { name: title }).closest('section') as HTMLElement)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
  const here = [person, thing].map(({ id }) => paths.cardDetail(fixtureIds.book, id));
  expect(linksOf(/^Who is who/).slice(0, 2)).toEqual(here);
  const updated = linksOf(/^Updated cards/);
  expect(updated).not.toHaveLength(0);
  expect(updated.filter((address) => here.includes(address ?? ''))).toEqual([]);
});

it('says that a wrong address is no book', () => {
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: patterns.bookHome, element: <BookHome /> }], {
        initialEntries: ['/books/nope'],
      })}
    />,
  );
  expect(screen.getByText('This book does not exist.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open library' })).toHaveAttribute('href', paths.library());
});

it('tells what the book has used, asks before it removes it, and Keep changes nothing', async () => {
  const remove = vi.fn(async () => undefined);
  const usage = vi.fn(async () => ({
    mode: 'medium' as const,
    recaps: 12,
    services: [
      { name: 'Claude', calls: 40, drawings: 0, share: 0.021, session: 0.105 },
      { name: 'Codex', calls: 9, drawings: 4, share: 0.004, session: 0.15 },
    ],
  }));
  vi.mocked(useBookImport).mockReturnValue({ remove, usage } as unknown as ReturnType<typeof useBookImport>);
  open();
  expect(
    await screen.findByText(
      'Medium AI use. 12 recaps took about 20% of a session of Claude (2% of a week) and about 3% of a session of Codex (less than 1% of a week) so far. A session is 5 hours.',
    ),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Remove book' }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep book' }));
  expect(remove).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Remove book' }));
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(remove).toHaveBeenCalledWith(fixtureIds.book);
  expect(await screen.findByText('Other screen')).toBeInTheDocument();
});

it('keeps the book when the server cannot be reached', async () => {
  vi.mocked(useBookImport).mockRestore();
  open();
  await userEvent.click(screen.getByRole('button', { name: 'Remove book' }));
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(await screen.findByRole('button', { name: 'Remove book' })).toBeEnabled();
  expect(screen.queryByText('Other screen')).toBeNull();
});
