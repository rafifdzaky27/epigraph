import { newId, now, type Op, type OpInput, type Relationship } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  KNOCK_MYSTERY,
  LAMP_MYSTERY,
  tinyNovelRows,
} from '@epigraph/shared/fixtures/tiny-novel';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyOp } from './apply-op';
import { fixtureStore, rowsFrom } from './fixture';
import * as data from './index';
import {
  currentTies,
  selectCard,
  selectCardScenes,
  selectLeftBehind,
  selectPreviously,
  selectRelationships,
  selectStory,
  selectSuggestion,
} from './select';

const { book } = fixtureIds;
const rowsAt = (last: number) => rowsFrom(tinyNovelRows({ read: allOrds(last) }));
const op = (input: OpInput) => ({ opId: newId(), at: now(), ...input }) as Op;

beforeEach(() => fixtureStore.reset(rowsAt(9)));

describe('applyOp', () => {
  it('hides everything of an unticked chapter at once', () => {
    const before = rowsAt(10);
    const after = applyOp(
      before,
      op({ type: 'read.untick', payload: { bookId: book, chapterIds: [fixtureIds.chapter(10)] } }),
    );
    const lamp = after.mystery.get(fixtureMysteryId(LAMP_MYSTERY));
    expect(before.mystery.get(fixtureMysteryId(LAMP_MYSTERY))?.answers).toHaveLength(1);
    expect(lamp?.answers).toEqual([]);
    expect(after.recap.has(fixtureIds.recap(10))).toBe(false);
    expect([...after.relationship.values()].some((row) => row.type === 'same_as')).toBe(false);
    expect(JSON.stringify([...after.card.values()])).not.toContain('did not drown');
    expect(after.chapter.get(fixtureIds.chapter(10))).toMatchObject({
      read: false,
      title: null,
      titleHidden: true,
    });
    expect(after.book.get(book)).toMatchObject({
      chaptersRead: 10,
      furthestChapterId: fixtureIds.chapter(9),
    });
  });

  it('keeps notes of hidden targets', () => {
    const target = fixtureCardId('Slackwater');
    const note = op({
      type: 'note.add',
      payload: { noteId: newId(), bookId: book, targetType: 'card', targetId: target, text: 'Check this' },
    });
    const untick = op({
      type: 'read.untick',
      payload: { bookId: book, chapterIds: [fixtureIds.chapter(9)] },
    });
    const after = [note, untick].reduce(applyOp, rowsAt(9));
    expect(after.card.has(target)).toBe(false);
    expect(after.note.size).toBe(1);
  });
});

describe('hooks', () => {
  it('show new content after a tick and hide it after unticking', () => {
    const { result } = renderHook(() => ({
      ops: data.useOps(),
      cards: data.useCards(book, { search: 'isolde' }),
    }));
    const summary = () => result.current.cards?.[0]?.summary;
    const first = summary();
    const chapterIds = [fixtureIds.chapter(10)];
    act(() => result.current.ops.dispatch({ type: 'read.tick', payload: { bookId: book, chapterIds } }));
    expect(summary()).toContain('did not drown');
    act(() => result.current.ops.dispatch({ type: 'read.untick', payload: { bookId: book, chapterIds } }));
    expect(summary()).toBe(first);
  });

  it('keep the text of the reader through ticks', () => {
    const cardId = fixtureCardId('Isolde Venn');
    const { result } = renderHook(() => ({ ops: data.useOps(), view: data.useCard(cardId) }));
    act(() =>
      result.current.ops.dispatch({ type: 'card.edit_summary', payload: { cardId, summary: 'My words' } }),
    );
    act(() =>
      result.current.ops.dispatch({
        type: 'read.tick',
        payload: { bookId: book, chapterIds: [fixtureIds.chapter(10)] },
      }),
    );
    expect(result.current.view?.card).toMatchObject({ summary: 'My words', edited: { summary: true } });
  });

  it('answer null for rows the reader may not see', () => {
    expect(renderHook(() => data.useCard(newId())).result.current).toBeNull();
    const { result } = renderHook(() => data.useMysteries(book, { view: 'open' }));
    expect(result.current?.map((mystery) => mystery.question).sort()).toEqual([KNOCK_MYSTERY, LAMP_MYSTERY]);
  });

  it('gives only the blurred copy of a doubtful picture', () => {
    const image = rowsAt(9).image.get(fixtureIds.image('tessa'));
    expect(image?.blurOnly).toBe(true);
    if (image) expect(data.imageSource(image, 'original')).toBe(data.imageSource(image, 'blur'));
  });
});

describe('selectors', () => {
  it('tell the latest three chapters in reading order', () => {
    expect(selectPreviously(rowsAt(9), book).map((item) => item.chapter.ord)).toEqual([7, 8, 9]);
  });

  it('suggest ticks for the position of another app until it is dismissed', () => {
    const rows = rowsAt(4);
    rows.position.set(book, {
      id: book,
      bookId: book,
      chapterId: fixtureIds.chapter(8),
      percentage: 0.5,
      device: 'Reader',
      at: now(),
      dismissed: false,
    });
    expect(selectSuggestion(rows, book)?.toTick.map((chapter) => chapter.ord)).toEqual([5, 6, 7]);
    const after = applyOp(rows, op({ type: 'position.dismiss', payload: { bookId: book } }));
    expect(selectSuggestion(after, book)).toBeNull();
  });

  it('believe a parent tie over a sibling tie between the same two people', () => {
    const rows = rowsAt(9);
    const [parent] = [...rows.relationship.values()].filter(({ type }) => type === 'parent');
    if (!parent) throw new Error('The fixture has no parent');
    const guess = { ...parent, id: newId(), type: 'sibling' as const, label: 'may be her brother' };
    rows.relationship.set(guess.id, { ...guess, fromCardId: parent.toCardId, toCardId: parent.fromCardId });
    const card = selectCard(rows, parent.toCardId);
    expect(card?.relationships.map(({ relationship }) => relationship.id)).toContain(parent.id);
    expect(card?.relationships.map(({ relationship }) => relationship.id)).not.toContain(guess.id);
    expect(selectRelationships(rows, book).relationships.map(({ id }) => id)).not.toContain(guess.id);
  });
});

it('uses a chosen picture for a book at once and returns to the cover', () => {
  const rows = rowsAt(9);
  const imageId = fixtureIds.image('bird');
  const chosen = applyOp(rows, op({ type: 'book.set_hero', payload: { bookId: book, imageId } }));
  expect(chosen.book.get(book)?.hero).toMatchObject({ imageId, width: 480 });
  const back = applyOp(chosen, op({ type: 'book.set_hero', payload: { bookId: book, imageId: null } }));
  expect(back.book.get(book)).toMatchObject({ hero: null, cover: { imageId: fixtureIds.image('cover') } });
});

describe('scenes of a card', () => {
  const corvin = fixtureCardId('Corvin Hale');
  const captioned = (caption: string, description: string | null = null) => {
    const rows = rowsAt(9);
    const imageId = fixtureIds.image('map');
    const map = rows.image.get(imageId);
    const recap = [...rows.recap.values()].find((row) => row.chapterId === fixtureIds.chapter(8));
    if (!map || !recap?.body) throw new Error('The fixture has no recap or map');
    rows.image.set(imageId, { ...map, description });
    const block = { type: 'picture' as const, id: newId(), imageId, caption, cardId: null };
    rows.recap.set(recap.id, { ...recap, body: { ...recap.body, blocks: [...recap.body.blocks, block] } });
    return rows;
  };

  it('finds a card by its name in the caption or in the description', () => {
    const [scene] = selectCardScenes(captioned('Corvin waits at the bay'), corvin);
    expect(scene).toMatchObject({ caption: 'Corvin waits at the bay', chapter: { ord: 8 } });
    expect(selectCardScenes(captioned('A man at the bay', 'Corvin Hale by the water'), corvin)).toHaveLength(
      1,
    );
    expect(selectCardScenes(captioned('Nobody at the bay'), corvin)).toEqual([]);
  });

  it('leaves out the pictures that the reader does not want to see', () => {
    const rows = captioned('Corvin waits at the bay');
    const imageId = fixtureIds.image('map');
    const map = rows.image.get(imageId);
    const settings = rows.settings.get(fixtureIds.settings);
    if (!map || !settings) throw new Error('The fixture has no map or settings');
    rows.image.set(imageId, { ...map, origin: 'ai' });
    for (const [pictures, count] of [
      ['all', 1],
      ['no_ai', 0],
      ['none', 0],
    ] as const) {
      rows.settings.set(settings.id, { ...settings, pictures });
      expect(selectCardScenes(rows, corvin)).toHaveLength(count);
    }
    rows.image.set(imageId, { ...map, origin: 'fanart' });
    rows.settings.set(settings.id, { ...settings, pictures: 'no_ai' });
    expect(selectCardScenes(rows, corvin)).toHaveLength(1);
  });

  it('leaves out what the card shows already', () => {
    const rows = captioned('Corvin waits at the bay');
    const card = rows.card.get(corvin);
    if (!card) throw new Error('The fixture has no such card');
    rows.card.set(corvin, { ...card, heroImageId: fixtureIds.image('map') });
    expect(selectCardScenes(rows, corvin)).toEqual([]);
  });

  it('loses the scenes of a chapter that is unticked', () => {
    const after = applyOp(
      captioned('Corvin waits at the bay'),
      op({ type: 'read.untick', payload: { bookId: book, chapterIds: [fixtureIds.chapter(8)] } }),
    );
    expect(selectCardScenes(after, corvin)).toEqual([]);
  });
});

describe('what stands now', () => {
  const rows = rowsAt(9);
  const [first] = [...rows.relationship.values()];
  if (!first) throw new Error('no fixture relationship');
  const tie = (id: string, type: Relationship['type'], label: string, ord: number) =>
    rows.relationship.set(id, { ...first, id, type, label, chapterId: fixtureIds.chapter(ord) });

  it('shows a changed tie only as it is after the latest chapter', () => {
    tie('a', 'ally', 'friend of', 2);
    tie('b', 'enemy', 'betrayed', 6);
    tie('c', 'other', 'asks to learn from', 3);
    tie('d', 'other', 'apprentice of', 7);
    const labels = currentTies(rows).map(({ label }) => label);
    expect(labels).toEqual(expect.arrayContaining(['betrayed', 'apprentice of', first.label]));
    expect(labels).not.toContain('friend of');
    expect(labels).not.toContain('asks to learn from');
  });

  it('follows the books of a series before the chapters, in both ways', () => {
    const rows = rowsAt(9);
    const [book] = [...rows.book.values()];
    const chapter = rows.chapter.get(fixtureIds.chapter(1));
    if (!book || !chapter) throw new Error('no fixture book');
    const [second, opening] = [newId(), newId()];
    rows.book.set(second, { ...book, id: second, seriesNumber: 1.5 });
    rows.chapter.set(opening, { ...chapter, id: opening, bookId: second, ord: 0 });
    const put = (type: Relationship['type'], label: string, chapterId: string) => {
      const id = newId();
      rows.relationship.set(id, { ...first, id, type, label, chapterId });
      return id;
    };
    rows.relationship.clear();
    put('ally', 'friend of', fixtureIds.chapter(9));
    const enemy = put('enemy', 'betrayed', opening);
    put('sibling', 'perhaps the sister of', fixtureIds.chapter(9));
    const spouse = put('spouse', 'wife of', opening);
    const labels = () => currentTies(rows).map(({ label }) => label);
    expect(labels().sort()).toEqual(['betrayed', 'wife of']);
    // Without the later book the ties are as book 1 told them.
    rows.relationship.delete(enemy);
    rows.relationship.delete(spouse);
    expect(labels().sort()).toEqual(['friend of', 'perhaps the sister of']);
  });
});

it('tells where a leading character was left who is not in the latest chapters', () => {
  const rows = rowsAt(9);
  const people = [...rows.card.values()].filter(({ kind }) => kind === 'character');
  const [away] = people.sort((a, b) => b.facts.length - a.facts.length);
  if (!away) throw new Error('no fixture character');
  for (const recap of rows.recap.values()) {
    if (!recap.body) continue;
    const isThere = recap.chapterId === fixtureIds.chapter(4);
    const others = recap.body.cardIds.filter((id) => id !== away.id);
    rows.recap.set(recap.id, {
      ...recap,
      body: { ...recap.body, cardIds: isThere ? [away.id, ...others] : others },
    });
  }
  const left = selectLeftBehind(rows, book).find(({ card }) => card.id === away.id);
  expect(left?.chapter.id).toBe(fixtureIds.chapter(4));
  expect(left?.summary).toBe(rows.recap.get(fixtureIds.recap(4))?.body?.summary);
});

it('finds words in the recaps of ticked chapters, the latest first', () => {
  const rows = rowsAt(9);
  const found = selectStory(rows, book, 'lamp');
  expect(found.length).toBeGreaterThan(1);
  expect(found.map(({ chapter }) => chapter.ord)).toEqual(
    found.map(({ chapter }) => chapter.ord).toSorted((a, b) => b - a),
  );
  for (const { text } of found) expect(text.toLowerCase()).toContain('lamp');
  expect(selectStory(rows, book, 'la')).toEqual([]);
  expect(selectStory(rowsAt(2), book, 'lamp').every(({ chapter }) => chapter.ord <= 2)).toBe(true);
});
