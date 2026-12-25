import {
  allOrds,
  chapters as fixture,
  fixtureIds,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { Chapters } from './Chapters';

const { book } = fixtureIds;

const open = () =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: patterns.chapters, element: <Chapters /> }], {
        initialEntries: [paths.chapters(book)],
      })}
    />,
  );

const readCount = () => [...fixtureStore.rows().chapter.values()].filter((chapter) => chapter.read).length;

beforeEach(() => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(4) }))));

it('shows no title of an unread chapter or part', () => {
  open();
  const page = document.body.textContent ?? '';
  for (const chapter of fixture.filter((chapter) => chapter.ord > 4)) {
    expect(page).not.toContain(chapter.title);
  }
});

it('unticks only after the reader confirms', async () => {
  const user = userEvent.setup();
  open();
  const tick = () => screen.getByRole('checkbox', { name: 'Chapter 2, read' });
  const before = readCount();

  await user.click(tick());
  await user.click(screen.getByRole('button', { name: 'Keep ticked' }));
  expect(readCount()).toBe(before);

  await user.click(tick());
  await user.click(screen.getByRole('button', { name: 'Untick' }));
  expect(readCount()).toBe(before - 1);
});

it('ticks up to a chosen chapter after naming the count', async () => {
  const user = userEvent.setup();
  open();
  const before = readCount();
  await user.click(screen.getByRole('button', { name: 'Tick up to a chapter' }));
  await user.click(screen.getByRole('checkbox', { name: 'Chapter 6, read' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('This marks 2 chapters as read.')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Tick' }));
  expect(readCount()).toBe(before + 2);
});
