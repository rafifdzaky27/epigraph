import {
  allOrds,
  chapters as fixture,
  fixtureIds,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Chapters } from './Chapters';
import { UndoBar } from './UndoBar';

const { book } = fixtureIds;

const open = (key = 'default') =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: patterns.chapters, element: <Chapters /> }], {
        initialEntries: [{ pathname: paths.chapters(book), key }],
      })}
    />,
  );

const chapterRows = () => [...fixtureStore.rows().chapter.values()];
const readOrds = () =>
  chapterRows()
    .filter((chapter) => chapter.read)
    .map((chapter) => chapter.ord)
    .sort((a, b) => a - b);
const box = (label: string) => screen.getByRole('checkbox', { name: `${label}, read` });
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(4) }))));
afterEach(() => vi.restoreAllMocks());

it('shows no title of an unread chapter or part', () => {
  open();
  const page = document.body.textContent ?? '';
  for (const chapter of fixture.filter((chapter) => chapter.ord > 4)) {
    expect(page).not.toContain(chapter.title);
  }
});

it('unticks one chapter only after a choice, and changes nothing when the sheet is closed', async () => {
  open();
  await userEvent.click(box('Chapter 2'));
  await press('Close');
  expect(readOrds()).toEqual([0, 1, 2, 3, 4]);

  await userEvent.click(box('Chapter 2'));
  await press('Untick only this chapter');
  expect(readOrds()).toEqual([0, 1, 3, 4]);
});

it('goes back to an earlier chapter with one operation, and can take that back', async () => {
  const dispatch = vi.spyOn(fixtureStore, 'dispatch');
  open();
  await userEvent.click(box('Chapter 2'));
  await press('I am here, untick the 2 chapters after');
  expect(readOrds()).toEqual([0, 1, 2]);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'read.untick' });
  expect(screen.getByRole('status')).toHaveTextContent('2 chapters unticked.');
  await press('Undo');
  expect(readOrds()).toEqual([0, 1, 2, 3, 4]);
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

it('ticks the next chapter at once and without a message', async () => {
  open();
  await userEvent.click(box('Chapter 5'));
  expect(readOrds()).toEqual([0, 1, 2, 3, 4, 5]);
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

it('undoes a tick up to a chapter and leaves a gap from before as it was', async () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [0, 1, 3, 4] })));
  open();
  await press('Tick up to a chapter');
  await userEvent.click(box('Chapter 6'));
  expect(readOrds()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  await press('Undo');
  expect(readOrds()).toEqual([0, 1, 3, 4]);
});

it('asks before a jump of more than three chapters, also for a single tick', async () => {
  fixtureStore.reset(rowsFrom(tinyNovelRows({ read: [0, 1] })));
  open();
  await userEvent.click(box('Chapter 5'));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Chapter 5 is 4 chapters past Chapter 1.');
  await press('Cancel');
  expect(readOrds()).toEqual([0, 1]);
  await userEvent.click(box('Chapter 5'));
  await press('Tick Chapter 5');
  expect(readOrds()).toEqual([0, 1, 5]);
});

it('offers the way back for a chapter that is chosen as the last one read', async () => {
  open();
  await press('Tick up to a chapter');
  await userEvent.click(box('Chapter 3'));
  await press('I am here, untick the chapter after');
  expect(readOrds()).toEqual([0, 1, 2, 3]);
});

it('takes the message away after some seconds', () => {
  vi.useFakeTimers();
  try {
    const onGone = vi.fn();
    render(<UndoBar text="2 chapters ticked." onUndo={() => undefined} onGone={onGone} />);
    vi.advanceTimersByTime(9000);
    expect(onGone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(onGone).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('opens the recap from the text of a read chapter, and leaves unticking to the circle', async () => {
  open();
  expect(screen.getByRole('link', { name: /Chapter 2/ })).toHaveAttribute(
    'href',
    paths.chapterRecap(book, fixtureIds.chapter(2)),
  );
  await userEvent.click(box('Chapter 2'));
  expect(screen.getByRole('dialog')).toHaveTextContent('Unticking hides everything');
});

it('opens at the last read chapter once, not after every tick', async () => {
  const seen: (string | null)[] = [];
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    seen.push(this.textContent);
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: 5000 } as DOMRect);
  try {
    open('a new visit');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('Chapter 4');
    await userEvent.click(box('Chapter 5'));
    expect(seen).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});
