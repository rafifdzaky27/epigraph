import type { Chapter } from '@epigraph/shared';
import { allOrds, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { localPlace, saveLocalPlace } from '../../data';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Reader } from './Reader';

const { book } = fixtureIds;

/** jsdom lays nothing out, so every chapter is one page here. The browser tests turn real pages. */
const open = (address = paths.reader(book)) => {
  const router = createMemoryRouter(
    [
      { path: patterns.reader, element: <Reader /> },
      { path: '*', element: <p>Other screen</p> },
    ],
    { initialEntries: [paths.bookHome(book), address] },
  );
  render(<RouterProvider router={router} />);
  return router;
};
const rows = () => fixtureStore.rows();
const chapterAt = (ord: number) => rows().chapter.get(fixtureIds.chapter(ord)) as Chapter;
/** The chapter in front. Those beside it are in the page too, out of sight and inert. */
const page = (name: string | RegExp = /./) =>
  waitFor(() => {
    const shown = document.querySelector<HTMLElement>('main section:not([inert])');
    expect(shown).toHaveAccessibleName(typeof name === 'string' ? name : expect.stringMatching(name));
    return shown as HTMLElement;
  });
const turn = (key: string) => userEvent.keyboard(`{${key}}`);
const showBars = async () => {
  await page();
  await turn('Escape');
};

const setWindow = (width: number, height: number) =>
  Object.assign(window, { innerWidth: width, innerHeight: height });

beforeEach(() => {
  setWindow(390, 700);
  localStorage.clear();
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(9) })));
});

it('opens at the first unread chapter, turns to the next one and keeps the place', async () => {
  open();
  expect(await page('Chapter 9')).toBeInTheDocument();
  // Only opening the book is no reading.
  expect(localPlace(book)).toBeNull();
  await turn('ArrowRight');
  expect(await page('Chapter 10')).toBeInTheDocument();
  await waitFor(() => expect(localPlace(book)).toMatchObject({ chapterId: fixtureIds.chapter(11) }));
  expect(chapterAt(10).read).toBe(false);
});

it('tells the server where the reader stopped when the book is closed', async () => {
  const router = open();
  await page();
  await turn('ArrowRight');
  expect(rows().place.get(book)).toBeUndefined();
  await turn('Escape');
  await userEvent.click(screen.getByRole('button', { name: /^Close the book/ }));
  expect(await screen.findByText('Other screen')).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(paths.bookHome(book));
  expect(rows().place.get(book)).toMatchObject({ chapterId: fixtureIds.chapter(11) });
});

it('opens a card on a name, without a word of chapters that are not read', async () => {
  open(paths.reader(book, fixtureIds.chapter(1)));
  const chapter = await page('Chapter 1');
  const name = chapter.querySelector<HTMLElement>('[data-card]') as HTMLElement;
  const id = name.dataset.card ?? '';
  await userEvent.click(name);
  const sheet = within(await screen.findByRole('dialog', { name: rows().card.get(id)?.name ?? '-' }));
  expect(sheet.getByText(/^Known since (Prologue|Chapter 1)$/)).toBeInTheDocument();
  const learned = within(sheet.getByRole('region', { name: 'Learned last' })).getAllByRole('listitem');
  expect(learned.length).toBeLessThanOrEqual(3);
  expect(learned[0]).toHaveTextContent(rows().card.get(id)?.facts.at(-1)?.text ?? '-');
  expect(sheet.getByRole('link', { name: 'Open card' })).toHaveAttribute('href', paths.cardDetail(book, id));
  expect(name).toHaveAttribute('data-open');
  await userEvent.click(sheet.getByRole('button', { name: /^Ask about/ }));
  expect(await screen.findByRole('dialog', { name: 'Ask' })).toHaveTextContent('Answers use');
  expect(name).not.toHaveAttribute('data-open');
});

it('puts the card beside the page where there is room, and Escape closes it', async () => {
  setWindow(1280, 800);
  open(paths.reader(book, fixtureIds.chapter(1)));
  const name = (await page('Chapter 1')).querySelector<HTMLElement>('[data-card]') as HTMLElement;
  name.focus();
  await turn('Enter');
  expect(await screen.findByRole('complementary')).toHaveTextContent('Known since');
  expect(screen.queryByRole('dialog')).toBeNull();
  await turn('Escape');
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(name).toHaveFocus();
});

it('marks a chapter at its end, only when asked to, and takes it back', async () => {
  open();
  const chapter = within(await page('Chapter 9'));
  expect(chapter.getByText('End of Chapter 9')).toBeInTheDocument();
  await userEvent.click(chapter.getByRole('button', { name: 'Mark Chapter 9 as read' }));
  expect(chapterAt(10).read).toBe(true);
  expect(chapter.getByText('Chapter 9 is read')).toBeInTheDocument();
  await userEvent.click(chapter.getByRole('button', { name: 'Undo' }));
  expect(chapterAt(10).read).toBe(false);
  await userEvent.click(chapter.getByRole('button', { name: 'Next chapter' }));
  expect(await page('Chapter 10')).toBeInTheDocument();
});

it('shows the pictures of a read chapter at its end, and none of an unread one', async () => {
  const withPicture = [...rows().recap.values()].find(({ body }) =>
    body?.blocks.some((block) => {
      const image = block.type === 'picture' ? rows().image.get(block.imageId) : undefined;
      return image && !image.blurOnly && image.origin !== 'book';
    }),
  );
  const chapterId = withPicture?.chapterId ?? '';
  open(paths.reader(book, chapterId));
  const end = (await page()).querySelector<HTMLElement>('[data-end]') as HTMLElement;
  const picture = within(end).getAllByRole('button', { name: /^Picture: / })[0];
  await userEvent.click(picture as HTMLElement);
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

it('marks the unread chapters before it too, and says how many', async () => {
  open(paths.reader(book, fixtureIds.chapter(12)));
  const chapter = within(await page('Interlude 2'));
  expect(chapter.getByText(/^3 chapters\./)).toBeInTheDocument();
  await userEvent.click(chapter.getByRole('button', { name: 'Mark up to Interlude 2 as read' }));
  expect([10, 11, 12, 13].map((ord) => chapterAt(ord).read)).toEqual([true, true, true, false]);
});

it('hides the titles of unread chapters in the contents, and jumps there and back', async () => {
  open();
  await showBars();
  await userEvent.click(screen.getByRole('button', { name: 'Contents and bookmarks' }));
  const sheet = within(await screen.findByRole('dialog', { name: 'Contents' }));
  expect(sheet.getByText(chapterAt(9).title ?? '-')).toBeInTheDocument();
  expect(sheet.queryByText('The Woman at the Lamp')).toBeNull();
  await userEvent.click(sheet.getByRole('button', { name: /^Chapter 3/ }));
  expect(await page('Chapter 3')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  await showBars();
  await userEvent.click(screen.getByRole('button', { name: /^Back to page/ }));
  expect(await page('Chapter 9')).toBeInTheDocument();
});

it('sets a bookmark with one tap, lists it and removes it', async () => {
  open();
  await page();
  const button = screen.getByRole('button', { name: 'Bookmark' });
  await userEvent.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect([...rows().bookmark.values()]).toMatchObject([{ chapterId: fixtureIds.chapter(10), offset: 0 }]);
  await showBars();
  await userEvent.click(screen.getByRole('button', { name: 'Contents and bookmarks' }));
  await userEvent.click(screen.getByLabelText('Bookmarks'));
  expect(screen.getByText('Chapter 9, page 1 · Today')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Remove bookmark' }));
  expect(screen.getByText(/^No bookmarks yet/)).toBeInTheDocument();
});

it('keeps the colours, the size and the way of moving', async () => {
  open();
  await showBars();
  await userEvent.click(screen.getByRole('button', { name: 'Text' }));
  await userEvent.click(screen.getByLabelText(/Sepia$/));
  const size = within(screen.getByRole('group', { name: 'Text size' }));
  const before = size.getByRole('status').textContent;
  await userEvent.click(size.getByRole('button', { name: 'More' }));
  expect(size.getByRole('status').textContent).not.toBe(before);
  await userEvent.click(screen.getByLabelText('Scrolling'));
  expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
  expect(JSON.parse(localStorage.getItem('epigraph.reader') ?? '{}')).toMatchObject({
    theme: 'sepia',
    move: 'scroll',
  });
  expect(screen.getByRole('main').parentElement).toHaveAttribute('data-reader-theme', 'sepia');
});

it('asks whether to go on where another device is', async () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  saveLocalPlace(book, { chapterId: fixtureIds.chapter(10), offset: 0, share: 0.5, at: at(1) });
  const chapterId = fixtureIds.chapter(12);
  const place = { id: book, bookId: book, chapterId, offset: 0, share: 0.8, at: at(2) };
  rows().place.set(book, { ...place, deviceId: 'another', deviceName: 'iPad' });
  open();
  expect(await screen.findByText(/^You are further on your iPad: Interlude 2/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Go there' }));
  expect(await page('Interlude 2')).toBeInTheDocument();
  expect(screen.queryByText(/^You are further/)).toBeNull();
});

const select = (paragraph: Element) => {
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  range.getBoundingClientRect = () => ({ top: 300, bottom: 330 }) as DOMRect;
  const selection = document.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent(document, new Event('selectionchange'));
};

it('saves selected words as a note and as a mystery', async () => {
  open(paths.reader(book, fixtureIds.chapter(1)));
  const chapter = await page('Chapter 1');
  const paragraph = chapter.querySelector('[data-at]') as HTMLElement;
  const words = paragraph.textContent?.slice(0, 20) ?? '-';
  const notes = rows().note.size;
  select(paragraph);
  await userEvent.click(await screen.findByRole('button', { name: 'Save as note' }));
  expect([...rows().note.values()].at(-1)).toMatchObject({
    targetId: fixtureIds.chapter(1),
    text: expect.stringContaining(words),
  });
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(rows().note.size).toBe(notes);

  select(paragraph);
  await userEvent.click(await screen.findByRole('button', { name: 'Save as mystery' }));
  await userEvent.type(screen.getByLabelText('What do you want to find out?'), 'Who is it?');
  await userEvent.click(screen.getByRole('button', { name: 'Save mystery' }));
  const mystery = [...rows().mystery.values()].find(({ question }) => question === 'Who is it?');
  expect(mystery?.clues).toMatchObject([
    { chapterId: fixtureIds.chapter(1), text: expect.stringContaining(words) },
  ]);
});

it('lets go of words that were selected by accident, so that taps work again', async () => {
  open(paths.reader(book, fixtureIds.chapter(1)));
  const chapter = await page('Chapter 1');
  const paragraph = chapter.querySelector('[data-at]') as HTMLElement;
  const name = chapter.querySelector<HTMLElement>('[data-card]') as HTMLElement;
  const isSelected = () => document.getSelection()?.isCollapsed === false;

  // The tap after a selection is for the selection, and the one after it is for the page.
  select(paragraph);
  await userEvent.click(name);
  expect(isSelected()).toBe(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(name);
  const sheet = await screen.findByRole('dialog');

  // The second tap of a double tap comes when the card is already open.
  select(name);
  expect(isSelected()).toBe(false);
  await userEvent.click(within(sheet).getByRole('link', { name: 'Open card' }));
  expect(await screen.findByText('Other screen')).toBeInTheDocument();
});

it('keeps the questions when Ask is closed, and the words in its field', async () => {
  open(paths.reader(book, fixtureIds.chapter(1)));
  const openAsk = async () => {
    await showBars();
    expect(screen.getByText(/^Page \d+ of \d+$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    return within(await screen.findByRole('dialog', { name: 'Ask' }));
  };
  const first = await openAsk();
  const field = first.getByRole('textbox');
  await userEvent.type(field, 'Who keeps the lamp?{Enter}');
  expect(await first.findByText('Who keeps the lamp?')).toBeInTheDocument();
  await userEvent.type(field, 'And why');
  await userEvent.click(first.getByRole('button', { name: 'Close' }));
  const again = await openAsk();
  expect(again.getByText('Who keeps the lamp?')).toBeInTheDocument();
  expect(again.getByRole('textbox')).toHaveValue('And why');
});

it('says that a wrong address is no book', async () => {
  open('/books/nope/read');
  expect(await screen.findByText('This book is not in your library.')).toBeInTheDocument();
});
