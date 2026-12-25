import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../App';
import { fixtureStore, rowsFrom } from '../data/fixture';
import { paths } from '../routes';

const { book } = fixtureIds;
const card = fixtureCardId('Tessa Venn');
const lamp = fixtureMysteryId(LAMP_MYSTERY);
const chapter = fixtureIds.chapter(6);
const TEXT = 'Half an hour of thinking';

const tick = (upTo: number) => fixtureStore.reset(rowsFrom(tinyNovelRows({ read: allOrds(upTo) })));
const rows = () => fixtureStore.rows();
const field = (name: string | RegExp) => screen.findByRole('textbox', { name });
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
const confirm = async (name: string) => {
  const dialogs = await screen.findAllByRole('dialog');
  await userEvent.click(within(dialogs.at(-1) as HTMLElement).getByRole('button', { name }));
};

const open = (address: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  const page = render(<RouterProvider router={router} />);
  const visitHome = async () => {
    await act(() => router.navigate(paths.library()));
    await waitFor(() => expect(screen.queryByDisplayValue(new RegExp(TEXT))).toBeNull());
  };
  return { router, visitHome, reload: page.unmount };
};

beforeEach(() => {
  localStorage.clear();
  // The phone layout: no query of a wider one matches.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  tick(6);
});
afterEach(() => vi.restoreAllMocks());

interface Editor {
  name: string;
  address: string;
  /** Opens the editor, when it does not stand on the screen already. */
  start?: () => Promise<void>;
  /** The same after the reader came back. Left out where the editor is open again by itself. */
  goOn?: () => Promise<void>;
  label: string | RegExp;
  save: () => Promise<void>;
  saved: () => unknown;
}

const noteTexts = () => [...rows().note.values()].map((note) => note.text);

const editors: Editor[] = [
  {
    name: 'a new note',
    address: `${paths.notes(book)}?new=1`,
    label: 'Your note',
    save: () => click('Save'),
    saved: noteTexts,
  },
  {
    name: 'a note on a card',
    address: paths.cardDetail(book, card),
    start: () => click('Add note'),
    goOn: () => click('Continue note'),
    label: 'Note',
    save: () => click('Save'),
    saved: noteTexts,
  },
  {
    name: 'a note at a chapter',
    address: paths.chapterRecap(book, chapter),
    start: () => click('Add note'),
    label: 'New note',
    save: () => click('Save note'),
    saved: noteTexts,
  },
  {
    name: 'a theory',
    address: paths.mysteryDetail(book, lamp),
    start: () => click('Write a theory'),
    label: 'Your theory',
    save: () => click('Save theory'),
    saved: () => rows().mystery.get(lamp)?.theory,
  },
  {
    name: 'a clue',
    address: paths.mysteryDetail(book, lamp),
    start: () => click('Add clue'),
    label: 'What did you notice?',
    save: () => click('Save clue'),
    saved: () =>
      rows()
        .mystery.get(lamp)
        ?.clues.map((clue) => clue.text),
  },
  {
    name: 'the answer of a solved mystery',
    address: paths.mysteryDetail(book, lamp),
    start: () => click('Mark as solved'),
    label: 'Answer (optional)',
    save: () => click('Mark as solved'),
    saved: () => rows().mystery.get(lamp)?.readerAnswer,
  },
  {
    name: 'a new mystery',
    address: `${paths.mysteries(book)}?new=1`,
    label: 'Question',
    save: () => click('Add mystery'),
    saved: () => [...rows().mystery.values()].map((mystery) => mystery.question),
  },
  {
    name: 'the summary of a card',
    address: paths.cardDetail(book, card),
    start: () => click('Edit'),
    goOn: () => click('Continue'),
    label: 'Summary',
    save: () => click('Save'),
    saved: () => rows().card.get(card)?.summary,
  },
  {
    name: 'a question',
    address: paths.ask(book),
    label: /^Ask about anything/,
    save: () => click('Send'),
    saved: () => [...rows().question.values()].map((question) => question.text),
  },
];

describe.each(editors)('$name', ({ address, start, goOn, label, save, saved }) => {
  it('is there again after another screen and after a reload, and gone once it is saved', async () => {
    const first = open(address);
    await start?.();
    await userEvent.type(await field(label), TEXT);
    await first.visitHome();
    await act(() => first.router.navigate(-1));
    await goOn?.();
    expect(((await field(label)) as HTMLTextAreaElement).value).toContain(TEXT);
    first.reload();

    const second = open(address);
    await goOn?.();
    expect(((await field(label)) as HTMLTextAreaElement).value).toContain(TEXT);
    await save();
    await waitFor(() => expect(JSON.stringify(saved())).toContain(TEXT));
    second.reload();
    expect(Object.keys(localStorage).filter((key) => key.startsWith('epigraph.draft'))).toEqual([]);
  });
});

describe('a draft', () => {
  it('of a card note stays when the reader taps beside the sheet', async () => {
    open(paths.cardDetail(book, card));
    await click('Add note');
    await userEvent.type(await field('Note'), TEXT);
    await userEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await click('Continue note');
    expect(await field('Note')).toHaveValue(TEXT);
  });

  it('is thrown away only after a question', async () => {
    const { reload } = open(paths.mysteryDetail(book, lamp));
    await click('Write a theory');
    await userEvent.type(await field('Your theory'), TEXT);
    await click('Cancel');
    await confirm('Keep');
    expect(await field('Your theory')).toHaveValue(TEXT);
    await click('Cancel');
    await confirm('Discard');
    expect(screen.queryByRole('textbox', { name: 'Your theory' })).toBeNull();
    reload();
    open(paths.mysteryDetail(book, lamp));
    expect(await screen.findByRole('button', { name: 'Write a theory' })).toBeInTheDocument();
  });

  it('of an empty editor closes without a question', async () => {
    open(paths.mysteryDetail(book, lamp));
    await click('Add clue');
    await click('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Add clue' })).toHaveFocus();
  });

  it('becomes a new note when the note was deleted somewhere else', async () => {
    const noteId = '019b0000-00ff-7000-8000-000000000001';
    fixtureStore.dispatch({
      type: 'note.add',
      payload: { noteId, bookId: book, targetType: 'card', targetId: card, text: 'Before' },
    });
    open(`${paths.notes(book)}?note=${noteId}`);
    await userEvent.type(await field('Your note'), `. ${TEXT}`);
    act(() => fixtureStore.dispatch({ type: 'note.delete', payload: { noteId } }));
    expect(await field('Your note')).toHaveValue(`Before. ${TEXT}`);
    await click('Save');
    expect([...rows().note.values()]).toMatchObject([{ targetId: card, text: `Before. ${TEXT}` }]);
  });

  it('of a card is hidden with the chapter behind it and returns with the tick', async () => {
    // A card whose summary changes with a chapter.
    const cardAt = (upTo: number, id: string) =>
      rowsFrom(tinyNovelRows({ read: allOrds(upTo) })).card.get(id);
    const found = allOrds(9).flatMap((ord) =>
      [...rowsFrom(tinyNovelRows({ read: allOrds(ord) })).card.values()].flatMap(({ id, summary }) => {
        const before = cardAt(ord - 1, id)?.summary;
        return before && before !== summary ? [{ id, last: ord }] : [];
      }),
    )[0];
    if (!found) throw new Error('No card has a second summary');
    const { id, last } = found;
    const summaryAt = (upTo: number) => cardAt(upTo, id)?.summary ?? '';
    tick(last);
    const { router } = open(paths.cardDetail(book, id));
    await click('Edit');
    await userEvent.type(await field('Summary'), ` ${TEXT}`);
    const typed = `${summaryAt(last)} ${TEXT}`;
    expect(await field('Summary')).toHaveValue(typed);

    act(() => tick(last - 1));
    expect(await field('Summary')).toHaveValue(summaryAt(last - 1));
    await act(() => router.navigate(paths.cards(book)));
    await screen.findByRole('searchbox');
    await act(() => router.navigate(-1));
    await click('Edit');
    expect(await field('Summary')).toHaveValue(summaryAt(last - 1));
    await click('Cancel');

    act(() => tick(last));
    await click('Continue');
    expect(await field('Summary')).toHaveValue(typed);
  });

  it('of a note remembers the text it began with, also when another device changes the note', async () => {
    const noteId = '019b0000-00ff-7000-8000-000000000002';
    const edit = (text: string) =>
      act(() => fixtureStore.dispatch({ type: 'note.edit', payload: { noteId, text } }));
    const dispatch = vi.spyOn(fixtureStore, 'dispatch');
    fixtureStore.dispatch({
      type: 'note.add',
      payload: { noteId, bookId: book, targetType: 'card', targetId: card, text: 'Before' },
    });
    open(`${paths.notes(book)}?note=${noteId}`);
    await userEvent.type(await field('Your note'), `. ${TEXT}`);
    edit('From the other device');
    await click('Save');
    expect(dispatch.mock.lastCall?.[0]).toEqual({
      type: 'note.edit',
      payload: { noteId, text: `Before. ${TEXT}`, was: 'Before' },
    });
  });

  it('of a mystery that was deleted somewhere else can be saved as a note', async () => {
    open(paths.mysteryDetail(book, lamp));
    await click('Write a theory');
    await userEvent.type(await field('Your theory'), TEXT);
    act(() => fixtureStore.dispatch({ type: 'mystery.delete', payload: { mysteryId: lamp } }));
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    await click('Save as note');
    expect(noteTexts()).toEqual([TEXT]);
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
  });
});
