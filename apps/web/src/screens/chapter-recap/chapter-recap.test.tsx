import { type Block, type Chapter, type Image, newId, type Recap, type RecapBody } from '@epigraph/shared';
import { allOrds, chapters, fixtureIds, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { fixtureStore, rowsFrom } from '../../data/fixture';
import { paths, patterns } from '../../routes';
import { ChapterRecap } from './ChapterRecap';
import { pointsOf } from './RecapContent';

const open = (ord: number) => {
  const router = createMemoryRouter(
    [
      { path: patterns.chapterRecap, element: <ChapterRecap /> },
      { path: '*', element: <p>Other screen</p> },
    ],
    { initialEntries: [paths.chapterRecap(fixtureIds.book, fixtureIds.chapter(ord))] },
  );
  return render(<RouterProvider router={router} />);
};

const recapAt = (ord: number) => fixtureStore.rows().recap.get(fixtureIds.recap(ord)) as Recap;

/** The state of Chapter 7 with everything else read up to it. */
const prepare = (chapter: Partial<Chapter>, recap: Partial<Recap> | null) => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(8) }));
  const id = fixtureIds.chapter(8);
  rows.chapter.set(id, { ...(rows.chapter.get(id) as Chapter), ...chapter });
  const recapId = fixtureIds.recap(8);
  if (recap) rows.recap.set(recapId, { ...(rows.recap.get(recapId) as Recap), ...recap });
  else rows.recap.delete(recapId);
  fixtureStore.reset(rows);
};

beforeEach(() => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(9) }))));

it('keeps every picture and diagram below the text it explains', () => {
  const text = (id: string) => ({ type: 'text', id }) as Block;
  const picture = (id: string) => ({ type: 'picture', id }) as Block;
  const points = pointsOf([text('a'), picture('b'), picture('c'), text('d')]);
  expect(points.map(({ id, visuals }) => [id, visuals.map((visual) => visual.id)])).toEqual([
    ['a', ['b', 'c']],
    ['d', []],
  ]);
});

it('shows the whole recap with its picture, cards and mysteries', async () => {
  open(8);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Chapter 7, The Fishskin Glove');
  const headings = within(screen.getByRole('main'))
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(headings).toEqual([
    'In short',
    'What happens',
    'Who is in this chapter',
    'If something is unclear',
    'You might have missed',
    'Scene by scene',
    'Mysteries in this chapter',
    'My notes',
  ]);
  const part = screen.getByRole('heading', { level: 3, name: 'The masked keeper' });
  const picture = screen.getByRole('button', { name: /^Open picture/ });
  // The picture stands between the title and the text that explains it.
  expect(part.compareDocumentPosition(picture)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByText('Why does the keeper wear a mask?')).toBeInTheDocument();
  await userEvent.click(picture);
  const viewer = within(screen.getByRole('dialog'));
  expect(viewer.getByRole('link', { name: 'Open card' })).toBeInTheDocument();
  await userEvent.click(viewer.getByRole('button', { name: 'Remove from recap' }));
  expect(screen.queryByRole('button', { name: /^Open picture/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
});

it('shows no title and nothing from a chapter that is not read', () => {
  const rows = rowsFrom(tinyNovelRows({ read: allOrds(9), showUnreadTitles: true }));
  fixtureStore.reset(rows);
  open(10);
  const unread = chapters.find((chapter) => chapter.ord === 10);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Chapter 9$/);
  expect(document.body).not.toHaveTextContent(unread?.title ?? 'missing');
  expect(screen.getByRole('button', { name: 'Mark as read' })).toBeInTheDocument();
});

it('hides a held recap until the reader confirms', async () => {
  prepare({ recapState: 'held' }, { body: null });
  open(8);
  expect(screen.queryByText('Main points')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Show recap' }));
  expect(screen.getByRole('button', { name: 'Keep hidden' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Keep hidden' }));
  expect(screen.getByText(/may contain a spoiler, so it is hidden/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Show recap' }));
  await userEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getByRole('status')).toHaveTextContent('opens as soon as it has been loaded');
});

it('says what is happening while there is no recap, and keeps the notes', () => {
  prepare({ recapState: 'running' }, null);
  const { unmount } = open(8);
  expect(screen.getByRole('status')).toHaveTextContent('This recap is being written.');
  expect(screen.getByRole('button', { name: 'Add note' })).toBeInTheDocument();
  unmount();
  prepare({ recapState: 'failed', recapJobId: fixtureIds.recap(50) }, null);
  open(8);
  expect(screen.getByRole('status')).toHaveTextContent('This recap could not be written.');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

it('counts a picture that may be a spoiler instead of showing it', async () => {
  const rows = fixtureStore.rows();
  const id = fixtureIds.image('keeper');
  const image = rows.image.get(id) as Image;
  const files = { ...image.files, thumb: null, screen: null, original: null };
  const images = new Map(rows.image).set(id, { ...image, files, blurOnly: true, description: null });
  fixtureStore.reset({ ...rows, image: images });
  open(8);
  expect(screen.queryByRole('button', { name: /^Open picture/ })).toBeNull();
  expect(screen.getByText('1 picture hidden. It may contain spoilers.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Review' }));
  await userEvent.click(screen.getByRole('button', { name: /Hidden picture/ }));
  expect(screen.getByRole('heading', { name: 'Show this picture?' })).toBeInTheDocument();
});

it('says that pictures are still being searched', () => {
  prepare({}, { picturesState: 'searching' });
  open(8);
  expect(
    screen.getByText('More pictures are on the way. You can already read the recap.'),
  ).toBeInTheDocument();
  expect(screen.getByText('What happens')).toBeInTheDocument();
  expect(recapAt(8).picturesState).toBe('searching');
});

it('adds, edits and deletes a note, and asks before deleting', async () => {
  open(8);
  const notes = () => [...fixtureStore.rows().note.values()].map(({ text }) => text);
  await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
  await userEvent.keyboard('First thought');
  await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(notes()).toEqual(['First thought']);
  await userEvent.click(screen.getByRole('button', { name: 'First thought' }));
  await userEvent.keyboard(', later');
  await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(notes()).toHaveLength(1);
  expect(notes()[0]).toContain(', later');
  await userEvent.click(screen.getByRole('button', { name: notes()[0] as string }));
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
  expect(notes()).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await userEvent.click(screen.getByRole('button', { name: 'Delete note' }));
  expect(notes()).toEqual([]);
});

it('leads to the chapters before and after, but not past the next one to read', () => {
  const linkTo = (ord: number) => paths.chapterRecap(fixtureIds.book, fixtureIds.chapter(ord));
  const around = () =>
    within(screen.getByRole('navigation', { name: 'Previous and next chapter' }))
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]);
  const first = open(8);
  expect(around()).toEqual([
    ['PreviousInterlude 1', linkTo(7)],
    ['NextChapter 8', linkTo(9)],
  ]);
  first.unmount();
  const last = open(9);
  expect(around()[1]).toEqual(['Next, not read yetChapter 9', linkTo(10)]);
  last.unmount();
  open(10);
  expect(around()).toEqual([['PreviousChapter 8', linkTo(9)]]);
});

it('leaves no empty point for a picture that is not on the device', () => {
  const recap = recapAt(8);
  const block = recap.body?.blocks.find(({ type }) => type === 'picture') as Block;
  const lone = { ...block, id: newId(), imageId: newId() } as Block;
  const points = () => document.querySelectorAll('.t-recap').length;
  const { unmount } = open(8);
  const before = points();
  unmount();
  prepare({}, { body: { ...(recap.body as RecapBody), blocks: [lone, ...(recap.body?.blocks ?? [])] } });
  open(8);
  expect(points()).toBe(before);
});

it('shows no caption that says nothing, and no count of pictures that cannot be opened', () => {
  const body = recapAt(8).body as RecapBody;
  const blocks = body.blocks.map((block) =>
    block.type === 'picture' ? { ...block, caption: 'An illustration in this chapter' } : block,
  );
  prepare({}, { body: { ...body, blocks, doubtfulPictures: 9 } });
  open(8);
  expect(screen.getByRole('button', { name: /^Open picture/ })).toBeInTheDocument();
  expect(screen.queryByText('An illustration in this chapter')).toBeNull();
  expect(screen.queryByText(/hidden\./)).toBeNull();
});
