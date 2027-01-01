import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type EntityMap,
  type Id,
  newId,
  OP_TYPES,
  type OpInput,
  OpsResponse,
  type OpType,
  type SyncType,
} from '@epigraph/shared';
import { allOrds, chapters, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { currentRev, nextRev } from '../db/index';
import { changedRows, setDeps, visibleIds, visibleRow } from '../db/visible';
import { insertRow, storeTinyNovel } from '../db/visible-fixture';
import { saveRating } from '../pictures/ratings';
import { createTestServices } from '../testing/index';
import { applyOps } from './index';

const AT = '2026-02-01T10:00:00.000Z';
const { book: bookId } = fixtureIds;
const chapterId = fixtureIds.chapter;

const used = new Set<OpType>();
afterAll(() => {
  expect(OP_TYPES.filter((type) => !used.has(type))).toEqual([]);
});

/** The fixture novel, read up to a chapter. `send` runs one operation and returns its error or null. */
const novel = (last = 6, options: Parameters<typeof createTestServices>[0] = {}) => {
  const test = createTestServices(options);
  const { services, db, ownerId } = test;
  storeTinyNovel(db, ownerId, allOrds(last));
  const send = (input: OpInput, opId = newId(), at = AT) => {
    used.add(input.type);
    return applyOps(services, ownerId, [{ opId, at, ...input }]).results[0]?.error;
  };
  const row = <T extends SyncType>(type: T, id: Id) =>
    (visibleRow(db, ownerId, type, id)?.data ?? null) as EntityMap[T] | null;
  const first = <T extends SyncType>(type: T, matches: (row: EntityMap[T]) => boolean = () => true) => {
    const found = (visibleIds(db, ownerId, bookId)[type] ?? [])
      .map((id) => row(type, id))
      .find((data) => data !== null && matches(data));
    if (!found) throw new Error(`No ${type} in the fixture`);
    return found;
  };
  return { ...test, send, row, first };
};

const addQuestion = (
  { db, ownerId }: ReturnType<typeof novel>,
  state: 'done' | 'held' | 'queued',
  ords = [1, 2],
): Id => {
  const id = newId();
  const clues = ords.map((ord) => ({ chapterId: chapterId(ord), quote: `Quote ${ord}` }));
  insertRow(db, 'questions', {
    id,
    owner_id: ownerId,
    book_id: bookId,
    text: 'Who lit it?',
    state,
    answer:
      state === 'queued'
        ? null
        : JSON.stringify({ kind: 'not_revealed', asOfChapterId: chapterId(2), clues }),
    scope: 'Prologue to Chapter 2',
    asked_at: AT,
    rev: nextRev(db, ownerId),
  });
  setDeps(db, 'question', id, ords.map(chapterId));
  return id;
};

/** One more text of a card from the book, known only from Chapter `ord`. */
const addText = (
  { db, ownerId }: ReturnType<typeof novel>,
  cardId: Id,
  text: { name: string; role?: 'name' | 'alias' } | { summary: string },
  ord: number,
): void => {
  const row = { id: newId(), owner_id: ownerId, card_id: cardId, created_at: AT };
  if ('name' in text) insertRow(db, 'card_names', { ...row, name: text.name, role: text.role ?? 'name' });
  else insertRow(db, 'card_summaries', { ...row, text: text.summary });
  setDeps(db, 'name' in text ? 'card_name' : 'card_summary', row.id, [chapterId(ord)]);
};

const later = (hour: number) => `2026-02-01T${hour}:00:00.000Z`;

describe('ticks', () => {
  it('queue a recap in reading order only for chapters without one', () => {
    const { db, send, row, services } = novel(2);
    db.prepare('DELETE FROM recaps WHERE chapter_id IN (?, ?)').run(chapterId(4), chapterId(5));
    expect(send({ type: 'read.tick_up_to', payload: { bookId, chapterId: chapterId(5) } })).toBeNull();
    expect(services.jobs.added.map(({ kind, ord, dedupeKey }) => [kind, ord, dedupeKey])).toEqual([
      ['recap', 4, `recap:${chapterId(4)}`],
      ['recap', 5, `recap:${chapterId(5)}`],
    ]);
    expect(row('chapter', chapterId(3))).toMatchObject({ read: true, recapState: 'ready', readAt: AT });
    expect(row('chapter', chapterId(4))).toMatchObject({ read: true, recapState: 'queued' });
    expect(row('chapter', chapterId(6))?.read).toBe(false);

    // A chapter that is ticked already keeps its date and gets no second recap.
    const tick: OpInput = { type: 'read.tick', payload: { bookId, chapterIds: [chapterId(4)] } };
    expect(send(tick, newId(), '2026-02-02T10:00:00.000Z')).toBeNull();
    expect(row('chapter', chapterId(4))?.readAt).toBe(AT);
    expect(services.jobs.added).toHaveLength(2);
  });

  it('cancel a waiting recap when the chapter is unticked, and hide what came from it', () => {
    const { db, send, row, services } = novel(5);
    db.prepare('DELETE FROM recaps WHERE chapter_id = ?').run(chapterId(5));
    db.prepare("UPDATE chapters SET recap_state = 'queued' WHERE id = ?").run(chapterId(5));
    const chapterIds = [chapterId(4), chapterId(5)];
    expect(send({ type: 'read.untick', payload: { bookId, chapterIds } })).toBeNull();
    expect(services.jobs.cancelled).toEqual([`recap:${chapterId(5)}`]);
    expect(row('chapter', chapterId(5))).toMatchObject({ read: false, recapState: 'none', title: null });
    expect(row('recap', fixtureIds.recap(4))).toBeNull();
    expect(send({ type: 'read.tick', payload: { bookId, chapterIds: [chapterId(4)] } })).toBeNull();
    expect(row('recap', fixtureIds.recap(4))).not.toBeNull();
    expect(services.jobs.added.filter(({ isLast }) => !isLast)).toEqual([]);
  });

  it('search again for the pictures of a recap that was hidden before they were found', () => {
    const { db, send, services } = novel(5);
    db.prepare("UPDATE recaps SET pictures_state = 'searching' WHERE id = ?").run(fixtureIds.recap(4));
    const payload = { bookId, chapterIds: [chapterId(4), chapterId(5)] };
    expect(send({ type: 'read.untick', payload })).toBeNull();
    expect(send({ type: 'read.tick', payload })).toBeNull();
    expect(services.jobs.added).toMatchObject([
      { kind: 'recap_pictures', chapterId: chapterId(4), targetId: fixtureIds.recap(4) },
    ]);
  });

  it('follow a later untick when an older tick arrives, and an untick always', () => {
    const { send, row, db, ownerId } = novel(5);
    const chapterIds = [chapterId(4), chapterId(5)];
    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(5)] } }, newId(), later(12));
    expect(send({ type: 'read.tick', payload: { bookId, chapterIds } }, newId(), later(11))).toBeNull();
    const upTo: OpInput = { type: 'read.tick_up_to', payload: { bookId, chapterId: chapterId(6) } };
    expect(send(upTo, newId(), later(11))).toBeNull();
    expect([4, 5, 6].map((ord) => row('chapter', chapterId(ord))?.read)).toEqual([true, false, true]);

    // The device that sent the tick has to hear that it does not count.
    const before = currentRev(db, ownerId);
    send(upTo, newId(), later(11));
    expect(visibleRow(db, ownerId, 'chapter', chapterId(5))?.rev).toBeGreaterThan(before);

    // Chapter 6 was ticked at 11. The clock of the other device can be slow.
    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(6)] } }, newId(), later(10));
    expect(row('chapter', chapterId(6))?.read).toBe(false);
    send(upTo, newId(), later(13));
    expect([5, 6].map((ord) => row('chapter', chapterId(ord))?.read)).toEqual([true, true]);
    // Older than the last untick, which was at 12.
    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(5)] } }, newId(), later(11));
    expect(row('chapter', chapterId(5))?.read).toBe(false);
  });

  it('refuse chapters that are not in the book', () => {
    const { send, db, row } = novel(0);
    const chapterIds = [chapterId(1), newId()];
    expect(send({ type: 'read.tick', payload: { bookId, chapterIds } })).toBe('not_found');
    expect(row('chapter', chapterId(1))?.read).toBe(false);
    db.prepare('UPDATE chapters SET included = 0 WHERE id = ?').run(chapterId(1));
    expect(send({ type: 'read.tick', payload: { bookId, chapterIds: [chapterId(1)] } })).toBe('not_found');
  });
});

describe('cards', () => {
  it('keep the text of the reader apart from the text from the book', () => {
    const { send, row, first } = novel();
    const before = first('card', (card) => card.aliases.length > 0 && card.summary !== '');
    const cardId = before.id;
    expect(send({ type: 'card.edit_name', payload: { cardId, name: 'My name' } })).toBeNull();
    expect(send({ type: 'card.edit_summary', payload: { cardId, summary: 'My words' } })).toBeNull();
    expect(send({ type: 'card.edit_aliases', payload: { cardId, aliases: ['One'] } })).toBeNull();
    expect(row('card', cardId)).toMatchObject({
      name: 'My name',
      summary: 'My words',
      aliases: ['One'],
      edited: { name: true, aliases: true, summary: true },
    });
    send({ type: 'card.edit_name', payload: { cardId, name: null } });
    send({ type: 'card.edit_summary', payload: { cardId, summary: null } });
    send({ type: 'card.edit_aliases', payload: { cardId, aliases: null } });
    expect(row('card', cardId)).toEqual(before);
  });

  it('hide a name from the book that the reader saved again, until its chapter is ticked', () => {
    const at = novel();
    const { send, row, first } = at;
    const { id: cardId, name: older } = first('card', (card) => !card.textDeps.name.includes(chapterId(6)));
    addText(at, cardId, { name: 'Zephyrine' }, 6);
    addText(at, cardId, { name: 'The Grey Hand', role: 'alias' }, 6);
    const shown = row('card', cardId);
    expect(shown).toMatchObject({ name: 'Zephyrine', textDeps: { name: [chapterId(6)] } });
    // The form sends the whole list, and a name with one word more.
    const aliases = [...(shown?.aliases ?? []), 'Auntie'];
    expect(aliases).toEqual(expect.arrayContaining([older, 'The Grey Hand']));
    send({ type: 'card.edit_aliases', payload: { cardId, aliases } });
    send({ type: 'card.edit_name', payload: { cardId, name: 'Old zephyrine' } });
    const saved = row('card', cardId);
    expect(saved).toMatchObject({ name: 'Old zephyrine', aliases });
    expect(saved?.textDeps.name).toEqual([chapterId(6)]);
    expect(saved?.textDeps.aliases).toContain(chapterId(6));

    const six = { bookId, chapterIds: [chapterId(6)] };
    send({ type: 'read.untick', payload: six });
    const hidden = row('card', cardId);
    expect(hidden).toMatchObject({ name: older, edited: { name: false, aliases: true } });
    expect(hidden?.aliases).toEqual(aliases.filter((alias) => alias !== 'The Grey Hand'));
    expect(JSON.stringify(hidden)).not.toMatch(/zephyrine|Grey Hand/i);

    // A change made meanwhile does not remove what the reader could not see.
    send({ type: 'card.edit_aliases', payload: { cardId, aliases: ['Auntie', 'Nan'] } });
    expect(row('card', cardId)?.aliases).toEqual(['Auntie', 'Nan']);
    send({ type: 'read.tick', payload: six });
    expect(row('card', cardId)).toMatchObject({
      name: 'Old zephyrine',
      aliases: ['Auntie', 'Nan', 'The Grey Hand'],
    });
  });

  it('disappear when the only name left is hidden', () => {
    const at = novel();
    const { db, send, row, first } = at;
    const { id: cardId } = first('card', (card) => card.facts.every((f) => f.chapterId !== chapterId(6)));
    db.prepare('DELETE FROM card_names WHERE card_id = ?').run(cardId);
    addText(at, cardId, { name: 'Zephyrine' }, 6);
    send({ type: 'card.edit_name', payload: { cardId, name: 'Zephyrine the Elder' } });
    expect(row('card', cardId)?.name).toBe('Zephyrine the Elder');
    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(6)] } });
    expect(row('card', cardId)).toBeNull();
    // A name of its own gives nothing away.
    send({ type: 'card.edit_name', payload: { cardId, name: 'Auntie' } });
    expect(row('card', cardId)?.name).toBe('Auntie');
  });

  it('hide a summary of the reader with the chapters of the text it was made from', () => {
    const at = novel();
    const { send, row, first } = at;
    const card = first('card', (item) => !item.textDeps.summary.includes(chapterId(6)));
    const cardId = card.id;
    addText(at, cardId, { summary: 'She lit the lamp.' }, 6);
    const chapterIds = row('card', cardId)?.textDeps.summary;
    expect(chapterIds).toEqual([chapterId(6)]);
    const write = (summary: string | null, from?: Id[]) =>
      send({ type: 'card.edit_summary', payload: { cardId, summary, ...(from && { chapterIds: from }) } });
    write('She lit the lamp, I am sure.', chapterIds);
    expect(row('card', cardId)).toMatchObject({
      summary: 'She lit the lamp, I am sure.',
      textDeps: { summary: chapterIds },
    });
    expect(row('card', cardId)?.updatedAt).toBe(first('card', (item) => item.id === cardId).updatedAt);

    const six = { bookId, chapterIds: [chapterId(6)] };
    send({ type: 'read.untick', payload: six });
    expect(row('card', cardId)).toMatchObject({ summary: card.summary, edited: { summary: false } });
    write('My text for now.', card.textDeps.summary);
    expect(row('card', cardId)).toMatchObject({ summary: 'My text for now.', edited: { summary: true } });
    // An offline device that still showed Chapter 6 sends its change now.
    write('She lit it herself.', chapterIds);
    expect(row('card', cardId)?.summary).not.toContain('lit it herself');
    send({ type: 'read.tick', payload: six });
    expect(row('card', cardId)?.summary).toBe('She lit it herself.');
    write(null);
    expect(row('card', cardId)).toMatchObject({ summary: 'She lit the lamp.', edited: { summary: false } });
  });

  it('bring their relationships along when a name from the reader makes them appear', () => {
    const { db, ownerId, send, first } = novel();
    const { id, fromCardId: cardId } = first('relationship');
    db.prepare(
      "DELETE FROM deps WHERE entity = 'card_name' AND entity_id IN (SELECT id FROM card_names WHERE card_id = ?)",
    ).run(cardId);
    expect(visibleRow(db, ownerId, 'relationship', id)).toBeNull();
    const since = currentRev(db, ownerId);
    expect(send({ type: 'card.edit_name', payload: { cardId, name: 'The keeper' } })).toBeNull();
    const changed = changedRows(db, ownerId, { bookId, since }).map((row) => row.id);
    expect(changed).toEqual(expect.arrayContaining([cardId, id]));
  });

  it('take a stored picture, and stay without one after it was removed', () => {
    const { send, row, first } = novel();
    const cardId = first('card', (card) => card.heroImageId === null).id;
    const imageId = fixtureIds.image('cover');
    expect(send({ type: 'card.set_hero', payload: { cardId, imageId } })).toBeNull();
    expect(row('card', cardId)).toMatchObject({ heroImageId: imageId });
    expect(row('card', cardId)?.images.map((image) => image.imageId)).toContain(imageId);
    expect(send({ type: 'card.set_hero', payload: { cardId, imageId: null } })).toBeNull();
    expect(row('card', cardId)?.heroImageId).toBeNull();
    expect(send({ type: 'card.set_hero', payload: { cardId, imageId: newId() } })).toBe('not_found');
  });
});

describe('the hero picture of a book', () => {
  it('brings its colours and background, and gives way to the cover while it is hidden', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'epigraph-test-'));
    try {
      const { db, ownerId, services, send, row, first } = novel(6, { dataDir });
      const image = first('image', (item) => item.deps.length > 0 && !item.blurOnly);
      const blur = await services.files.put(db, ownerId, new Uint8Array([1, 2, 3]), 'image/webp');
      const palette = JSON.stringify({ background: '#010101', glow: '#020202', accent: '#030303' });
      db.prepare('UPDATE images SET blur_file_id = ?, palette = ? WHERE id = ?').run(
        blur.id,
        palette,
        image.id,
      );
      expect(send({ type: 'book.set_hero', payload: { bookId, imageId: image.id } })).toBeNull();
      expect(row('book', bookId)).toMatchObject({
        hero: { imageId: image.id },
        palette: JSON.parse(palette),
        backdrop: 'data:image/webp;base64,AQID',
      });

      send({ type: 'read.untick', payload: { bookId, chapterIds: image.deps } });
      const hidden = row('book', bookId);
      expect(hidden).toMatchObject({ hero: null, backdrop: null });
      expect(hidden?.palette).not.toEqual(JSON.parse(palette));

      expect(send({ type: 'book.set_hero', payload: { bookId, imageId: null } })).toBeNull();
      expect(row('book', bookId)).toMatchObject({
        hero: null,
        cover: { imageId: fixtureIds.image('cover') },
      });
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('notes', () => {
  it('are added, changed and deleted, also when their target is hidden', () => {
    const { send, row } = novel(0);
    const noteId = newId();
    const add: OpInput = {
      type: 'note.add',
      payload: { noteId, bookId, targetType: 'chapter', targetId: chapterId(3), text: 'Look again' },
    };
    expect(send(add)).toBeNull();
    expect(send(add)).toBe('conflict');
    expect(send({ type: 'note.edit', payload: { noteId, text: 'Later' } })).toBeNull();
    expect(row('note', noteId)).toMatchObject({ text: 'Later', targetId: chapterId(3) });
    expect(send({ type: 'note.delete', payload: { noteId } })).toBeNull();
    expect(row('note', noteId)).toBeNull();
    expect(send({ type: 'note.edit', payload: { noteId, text: 'Too late' } })).toBe('not_found');
  });

  it('of a card keep the last change when an older one arrives later', () => {
    const { send, row, first } = novel();
    const cardId = first('card').id;
    const write = (text: string, at: string) => {
      const inputs: OpInput[] = [
        { type: 'card.edit_name', payload: { cardId, name: text } },
        { type: 'card.edit_aliases', payload: { cardId, aliases: [text] } },
        { type: 'card.edit_summary', payload: { cardId, summary: text, chapterIds: [] } },
      ];
      for (const input of inputs) expect(send(input, newId(), at)).toBeNull();
    };
    write('Newer', later(12));
    write('Older', later(11));
    expect(row('card', cardId)).toMatchObject({ name: 'Newer', aliases: ['Newer'], summary: 'Newer' });
    write('Newest', later(12));
    expect(row('card', cardId)?.name).toBe('Newest');
  });

  describe('changed on two devices', () => {
    const start = () => {
      const at = novel();
      const [noteId, mysteryId] = [newId(), at.first('mystery').id];
      at.send({
        type: 'note.add',
        payload: { noteId, bookId, targetType: 'book', targetId: bookId, text: 'First' },
      });
      at.send({ type: 'mystery.write_theory', payload: { mysteryId, theory: 'First' } });
      const write = (text: string, hour: number, was?: string) => {
        const from = was === undefined ? {} : { was };
        const note: OpInput = { type: 'note.edit', payload: { noteId, text, ...from } };
        const theory: OpInput = {
          type: 'mystery.write_theory',
          payload: { mysteryId, theory: text, ...from },
        };
        for (const input of [note, theory]) expect(at.send(input, newId(), later(hour))).toBeNull();
      };
      const shown = () => [at.row('note', noteId)?.text, at.row('mystery', mysteryId)?.theory];
      const kept = (targetType: 'book' | 'mystery') =>
        (visibleIds(at.db, at.ownerId, bookId).note ?? [])
          .flatMap((id) => at.row('note', id) ?? [])
          .filter((note) => note.id !== noteId && note.targetType === targetType)
          .map((note) => note.text)
          .sort();
      return { ...at, write, shown, kept, mysteryId };
    };

    it('keep an older text that arrives later as a note of its own', () => {
      for (const was of ['First', undefined]) {
        const { write, shown, kept, row, db, ownerId, mysteryId } = start();
        write('Newer', 12, 'First');
        write('Older', 11, was);
        expect(shown()).toEqual(['Newer', 'Newer']);
        expect([kept('book'), kept('mystery')]).toEqual([['Older'], ['Older']]);
        const added = (visibleIds(db, ownerId, bookId).note ?? []).flatMap((id) => row('note', id) ?? []);
        expect(added.find((note) => note.targetType === 'mystery')?.targetId).toBe(mysteryId);
      }
    });

    it('keep the text that a newer one replaces without having seen it', () => {
      const { write, shown, kept } = start();
      write('Laptop', 11, 'First');
      write('Tablet', 12, 'First');
      expect(shown()).toEqual(['Tablet', 'Tablet']);
      expect([kept('book'), kept('mystery')]).toEqual([['Laptop'], ['Laptop']]);
    });

    it('replace a text that the editor started from, whatever the clocks say', () => {
      const { write, shown, kept } = start();
      write('Second', 12, 'First');
      write('Third', 11, 'Second ');
      write('Third', 10, 'First');
      expect(shown()).toEqual(['Third', 'Third']);
      expect([kept('book'), kept('mystery')]).toEqual([[], []]);
    });

    it('keep a theory that was removed elsewhere before it was seen', () => {
      const { send, row, write, kept, mysteryId } = start();
      write('Laptop', 11, 'First');
      const remove: OpInput = {
        type: 'mystery.write_theory',
        payload: { mysteryId, theory: null, was: 'First' },
      };
      send(remove, newId(), later(12));
      expect(row('mystery', mysteryId)?.theory).toBeNull();
      expect(kept('mystery')).toEqual(['Laptop']);
    });
  });
});

describe('mysteries', () => {
  it('of the reader can be changed and deleted, with their clues', () => {
    const { send, row, first } = novel();
    const [mysteryId, clueId] = [newId(), newId()];
    const cardId = first('card').id;
    const question = 'Where is the key?';
    expect(
      send({ type: 'mystery.add', payload: { mysteryId, bookId, question, cardIds: [cardId] } }),
    ).toBeNull();
    const edited: OpInput = { type: 'mystery.edit_question', payload: { mysteryId, question: 'Which key?' } };
    expect(send(edited)).toBeNull();
    expect(send({ type: 'mystery.write_theory', payload: { mysteryId, theory: 'In the sea' } })).toBeNull();
    const clue = { clueId, mysteryId, chapterId: chapterId(2), text: 'A clue', quote: null };
    expect(send({ type: 'clue.add', payload: clue })).toBeNull();
    expect(row('mystery', mysteryId)).toMatchObject({
      question: 'Which key?',
      theory: 'In the sea',
      cardIds: [cardId],
      status: 'open',
      clues: [{ id: clueId, origin: 'user', deps: [] }],
    });
    expect(send({ type: 'clue.delete', payload: { mysteryId, clueId } })).toBeNull();
    expect(row('mystery', mysteryId)?.clues).toEqual([]);
    expect(send({ type: 'mystery.delete', payload: { mysteryId } })).toBeNull();
    expect(row('mystery', mysteryId)).toBeNull();
  });

  it('from the book keep their question and clues', () => {
    const { send, first } = novel();
    const mystery = first('mystery', (item) => item.origin === 'ai' && item.clues.length > 0);
    const clueId = mystery.clues[0]?.id ?? '';
    const payload = { mysteryId: mystery.id, question: 'Changed' };
    expect(send({ type: 'mystery.edit_question', payload })).toBe('not_allowed');
    expect(send({ type: 'clue.delete', payload: { mysteryId: mystery.id, clueId } })).toBe('not_allowed');
  });

  it('are solved by the reader, or by an accepted answer while its chapters are ticked', () => {
    const { send, row, db, ownerId, first } = novel();
    const mysteryId = first('mystery', (item) => item.deps.every((id) => id !== chapterId(6))).id;
    const solve = (status: 'open' | 'solved') =>
      send({ type: 'mystery.set_status', payload: { mysteryId, status, answer: 'It was the wind' } });
    solve('solved');
    expect(row('mystery', mysteryId)).toMatchObject({ status: 'solved', readerAnswer: 'It was the wind' });
    solve('open');
    expect(row('mystery', mysteryId)).toMatchObject({ status: 'open', readerAnswer: null });

    const addAnswer = (text: string) => {
      const id = newId();
      insertRow(db, 'mystery_answers', {
        id,
        owner_id: ownerId,
        mystery_id: mysteryId,
        text,
        sources: JSON.stringify([{ chapterId: chapterId(6), quote: 'A quote' }]),
        created_at: AT,
      });
      setDeps(db, 'mystery_answer', id, [chapterId(6)]);
      return id;
    };
    const [good, bad] = [addAnswer('An answer'), addAnswer('Another answer')];
    expect(send({ type: 'mystery.reject_answer', payload: { mysteryId, answerId: bad } })).toBeNull();
    expect(send({ type: 'mystery.accept_answer', payload: { mysteryId, answerId: good } })).toBeNull();
    expect(send({ type: 'mystery.accept_answer', payload: { mysteryId, answerId: newId() } })).toBe(
      'not_found',
    );
    const solved = row('mystery', mysteryId);
    expect(solved?.status).toBe('solved');
    expect(solved?.answers.map((answer) => answer.id)).not.toContain(bad);

    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(6)] } });
    expect(row('mystery', mysteryId)?.status).toBe('open');
    expect(JSON.stringify(row('mystery', mysteryId))).not.toContain('An answer');
    send({ type: 'read.tick', payload: { bookId, chapterIds: [chapterId(6)] } });
    expect(row('mystery', mysteryId)?.status).toBe('solved');
  });

  it('can come from a question, whose clues hide with their chapters', () => {
    const at = novel();
    const { send, row } = at;
    const questionId = addQuestion(at, 'done');
    const save = (from: Id, mysteryId: Id, clueIds: Id[]) =>
      send({ type: 'question.save_as_mystery', payload: { questionId: from, mysteryId, clueIds } });
    const mysteryId = newId();
    expect(save(questionId, mysteryId, [newId()])).toBe('bad_request');
    expect(row('mystery', mysteryId)).toBeNull();
    expect(save(questionId, mysteryId, [newId(), newId()])).toBeNull();
    expect(save(questionId, newId(), [newId(), newId()])).toBe('conflict');
    expect(row('question', questionId)?.mysteryId).toBe(mysteryId);
    expect(row('mystery', mysteryId)?.clues.map((clue) => clue.text)).toEqual(['Quote 1', 'Quote 2']);

    send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(2)] } });
    expect(row('mystery', mysteryId)?.clues.map((clue) => clue.text)).toEqual(['Quote 1']);
    expect(row('question', questionId)).toMatchObject({ state: 'hidden', answer: null, deps: [] });

    send({ type: 'mystery.delete', payload: { mysteryId } });
    expect(row('question', questionId)?.mysteryId).toBeNull();
    expect(save(addQuestion(at, 'queued'), newId(), [])).toBe('bad_request');
    expect(save(addQuestion(at, 'held', [1]), newId(), [newId()])).toBe('content_hidden');
  });
});

it('a question can be saved again when the mystery it was linked to is hidden', () => {
  const at = novel();
  const { db, ownerId, send, row } = at;
  const hiddenId = newId();
  insertRow(db, 'mysteries', {
    id: hiddenId,
    owner_id: ownerId,
    series_id: fixtureIds.series,
    question: 'Who lit it?',
    origin: 'ai',
    rev: nextRev(db, ownerId),
    created_at: AT,
  });
  setDeps(db, 'mystery', hiddenId, [chapterId(3)]);
  const questionId = addQuestion(at, 'done');
  db.prepare('UPDATE questions SET mystery_id = ? WHERE id = ?').run(hiddenId, questionId);
  const save = (mysteryId: Id) =>
    send({
      type: 'question.save_as_mystery',
      payload: { questionId, mysteryId, clueIds: [newId(), newId()] },
    });
  expect(save(newId())).toBe('conflict');
  send({ type: 'read.untick', payload: { bookId, chapterIds: [chapterId(3)] } });
  const mysteryId = newId();
  expect(save(mysteryId)).toBeNull();
  expect(row('question', questionId)?.mysteryId).toBe(mysteryId);
});

describe('recaps', () => {
  it('remember a removed, restored and exchanged picture', () => {
    const { send, row, first } = novel(chapters.length - 1);
    const hasPicture = (recap: EntityMap['recap']) =>
      recap.body?.blocks.some((block) => block.type === 'picture') ?? false;
    const recap = first('recap', hasPicture);
    const recapId = recap.id;
    const pictures = () => row('recap', recapId)?.body?.blocks.filter((block) => block.type === 'picture');
    const before = pictures() ?? [];
    const blockId = before[0]?.id ?? '';
    expect(send({ type: 'recap.remove_picture', payload: { recapId, blockId } })).toBeNull();
    expect(pictures()).toHaveLength(before.length - 1);
    expect(send({ type: 'recap.restore_picture', payload: { recapId, blockId } })).toBeNull();
    expect(pictures()).toEqual(before);
    const imageId = fixtureIds.image('cover');
    expect(send({ type: 'recap.set_picture', payload: { recapId, blockId, imageId } })).toBeNull();
    expect(pictures()?.[0]).toMatchObject({ id: blockId, imageId });
    const other = recap.body?.blocks.find((block) => block.type !== 'picture')?.id ?? '';
    expect(send({ type: 'recap.remove_picture', payload: { recapId, blockId: other } })).toBe('not_found');
  });
});

describe('what the reader thinks of a picture', () => {
  const words = { faults: ['clothes' as const], note: 'She wears a coat' };

  it('keeps a liked picture on its card until the like is taken back', () => {
    const { db, send, row, first } = novel();
    const { id: cardId, heroImageId } = first('card', (card) => card.heroImageId !== null);
    const imageId = heroImageId ?? '';
    const own = () =>
      db.prepare('SELECT user_hero_image_id FROM cards WHERE id = ?').pluck().get(cardId) ?? null;
    const target = { type: 'card' as const, cardId };
    const rate = (liked: boolean | null, more: object = { faults: [], note: null }) =>
      send({ type: 'picture.rate', payload: { imageId, target, liked, ...words, ...more } });

    expect(rate(true)).toBeNull();
    expect(row('image', imageId)?.rating).toEqual({ liked: true, faults: [], note: null, redraw: null });
    expect(own()).toBe(imageId);

    expect(rate(false, words)).toBeNull();
    expect(row('image', imageId)?.rating).toEqual({ liked: false, ...words, redraw: null });
    expect(own()).toBeNull();
    // It still shows until there is a better one.
    expect(row('card', cardId)?.heroImageId).toBe(imageId);

    expect(rate(null)).toBeNull();
    expect(row('image', imageId)?.rating).toBeNull();
  });

  it('keeps a liked picture in its recap', () => {
    const { db, send, row } = novel();
    const recapId = fixtureIds.recap(3);
    const block = row('recap', recapId)?.body?.blocks.find((item) => item.type === 'picture');
    if (block?.type !== 'picture') throw new Error('No picture in the recap');
    const target = { type: 'recap_block' as const, recapId, blockId: block.id };
    const rate = (liked: boolean | null) =>
      send({
        type: 'picture.rate',
        payload: { imageId: block.imageId, target, liked, faults: [], note: null },
      });
    const edits = () => db.prepare('SELECT image_id, removed FROM recap_edits').all();
    expect(rate(true)).toBeNull();
    expect(edits()).toEqual([{ image_id: block.imageId, removed: 0 }]);
    expect(rate(null)).toBeNull();
    expect(edits()).toEqual([]);
    expect(row('recap', recapId)?.body?.blocks).toContainEqual(block);
  });

  it('keeps the last answer when an older one arrives later', () => {
    const { db, ownerId, send, row, first } = novel();
    const { id: cardId, heroImageId } = first('card', (card) => card.heroImageId !== null);
    const imageId = heroImageId ?? '';
    const target = { type: 'card' as const, cardId };
    const rate = (liked: boolean | null, at: string) =>
      send({ type: 'picture.rate', payload: { imageId, target, liked, ...words } }, newId(), at);
    expect(rate(true, '2026-01-02T10:00:00.000Z')).toBeNull();
    expect(rate(null, '2026-01-02T09:00:00.000Z')).toBeNull();
    expect(row('image', imageId)?.rating?.liked).toBe(true);
    // The words of a request for a new picture count too.
    saveRating(db, ownerId, { imageId, target, liked: false, ...words, at: '2026-01-02T12:00:00.000Z' });
    expect(rate(null, '2026-01-02T11:00:00.000Z')).toBeNull();
    expect(row('image', imageId)?.rating?.liked).toBe(false);
  });

  it('refuses a picture that the reader cannot see, and hides the words together with the picture', () => {
    const { send, row, first } = novel();
    const image = first('image', (item) => item.deps.length > 0);
    const target = { type: 'card' as const, cardId: first('card').id };
    const rate = (imageId: Id) =>
      send({ type: 'picture.rate', payload: { imageId, target, liked: false, ...words } });
    expect(rate(newId())).toBe('not_found');
    expect(rate(image.id)).toBeNull();
    expect(send({ type: 'read.untick', payload: { bookId, chapterIds: image.deps } })).toBeNull();
    expect(row('image', image.id)).toBeNull();
  });
});

describe('content held back by the spoiler check', () => {
  it('is sent only after the reader asked for it', () => {
    const at = novel();
    const { db, send, row, first } = at;
    const reveal = (targetType: 'recap' | 'question' | 'image', targetId: Id) =>
      send({ type: 'held.reveal', payload: { targetType, targetId } });

    const recapId = fixtureIds.recap(3);
    db.prepare('UPDATE recaps SET held = 1 WHERE id = ?').run(recapId);
    db.prepare("UPDATE chapters SET recap_state = 'held' WHERE id = ?").run(chapterId(3));
    expect(row('recap', recapId)?.body).toBeNull();
    expect(reveal('recap', recapId)).toBeNull();
    expect(row('recap', recapId)?.body).not.toBeNull();
    expect(row('chapter', chapterId(3))?.recapState).toBe('ready');

    const questionId = addQuestion(at, 'held');
    expect(row('question', questionId)).toMatchObject({ state: 'held', answer: null });
    expect(reveal('question', questionId)).toBeNull();
    expect(row('question', questionId)?.answer).not.toBeNull();

    const image = first('image', (item) => item.blurOnly);
    expect(image).toMatchObject({ description: null, files: { thumb: null, screen: null, original: null } });
    expect(reveal('image', image.id)).toBeNull();
    expect(row('image', image.id)?.files.original).not.toBeNull();
  });
});

describe('small marks', () => {
  it('are kept: seen, dismissed position and settings', () => {
    const { db, ownerId, send, row, first } = novel(1);
    const cardId = first('card').id;
    const mysteryId = first('mystery').id;
    send({ type: 'seen.mark', payload: { targetType: 'card', targetIds: [cardId] } });
    send({ type: 'seen.mark', payload: { targetType: 'mystery', targetIds: [mysteryId] } });
    expect([row('card', cardId)?.seenAt, row('mystery', mysteryId)?.seenAt]).toEqual([AT, AT]);

    const positionId = newId();
    insertRow(db, 'kosync_progress', {
      id: positionId,
      owner_id: ownerId,
      document: 'x',
      book_id: bookId,
      chapter_id: chapterId(2),
      progress: 'x',
      percentage: 0.2,
      at: AT,
      rev: nextRev(db, ownerId),
    });
    expect(send({ type: 'position.dismiss', payload: { bookId } })).toBeNull();
    expect(row('position', positionId)?.dismissed).toBe(true);

    expect(row('chapter', chapterId(9))).toMatchObject({ title: null, titleHidden: true });
    expect(send({ type: 'settings.update', payload: { showUnreadTitles: true } })).toBeNull();
    const title = chapters.find((chapter) => chapter.ord === 9)?.title;
    expect(row('chapter', chapterId(9))).toMatchObject({ title, titleHidden: false });
    expect(send({ type: 'settings.update', payload: { pictures: 'no_ai' } })).toBeNull();
    expect(row('chapter', chapterId(9))).toMatchObject({ title });
  });

  it('keep the last place that the reader was at, not the last one that arrives', () => {
    const { send, row } = novel(3);
    const place = (ord: number, deviceName: string) =>
      ({
        type: 'place.save',
        payload: { bookId, chapterId: chapterId(ord), offset: 40, share: 0.3, deviceId: newId(), deviceName },
      }) as const;
    expect(send(place(5, 'iPad'), newId(), later(12))).toBeNull();
    // From a phone that was offline for a while.
    expect(send(place(2, 'iPhone'), newId(), later(11))).toBeNull();
    expect(row('place', bookId)).toMatchObject({
      chapterId: chapterId(5),
      offset: 40,
      deviceName: 'iPad',
      at: later(12),
    });
    expect(send(place(4, 'iPhone'), newId(), later(13))).toBeNull();
    expect(row('place', bookId)).toMatchObject({ chapterId: chapterId(4), deviceName: 'iPhone' });
    const foreign = { ...place(4, 'iPhone').payload, chapterId: newId() };
    expect(send({ type: 'place.save', payload: foreign }, newId(), later(14))).toBe('not_found');
  });

  it('keep bookmarks also in chapters that are not ticked', () => {
    const { send, row } = novel(3);
    const bookmarkId = newId();
    const add: OpInput = {
      type: 'bookmark.add',
      payload: { bookmarkId, bookId, chapterId: chapterId(8), offset: 12, text: 'The water rose' },
    };
    expect(send(add)).toBeNull();
    expect(send(add)).toBe('conflict');
    expect(row('bookmark', bookmarkId)).toEqual({
      id: bookmarkId,
      bookId,
      chapterId: chapterId(8),
      offset: 12,
      text: 'The water rose',
      createdAt: AT,
    });
    expect(send({ type: 'bookmark.delete', payload: { bookmarkId } })).toBeNull();
    expect(row('bookmark', bookmarkId)).toBeNull();
    expect(send({ type: 'bookmark.delete', payload: { bookmarkId } })).toBe('not_found');
  });

  it('never lie in the future, because that would hide later updates', () => {
    const { send, row, first } = novel(1);
    const cardId = first('card').id;
    const mark: OpInput = { type: 'seen.mark', payload: { targetType: 'card', targetIds: [cardId] } };
    send(mark, newId(), '2999-01-01T00:00:00.000Z');
    expect(Date.parse(row('card', cardId)?.seenAt ?? '')).toBeLessThanOrEqual(Date.now());
  });
});

describe('POST /api/ops', () => {
  it('runs each operation once, goes on after a bad one and publishes one event', async () => {
    const { app, published } = novel(0);
    const tick = (n: number) => ({
      opId: newId(),
      type: 'read.tick',
      payload: { bookId, chapterIds: [chapterId(n)] },
      at: AT,
    });
    const refused = { ...tick(1), payload: { bookId: newId(), chapterIds: [chapterId(1)] } };
    const broken = { opId: 'odd', type: 'read.everything' };
    const ops = [tick(1), broken, null, refused, tick(2)];
    const post = async () => {
      const response = await app.request('/api/ops', { method: 'POST', body: JSON.stringify({ ops }) });
      expect(response.status).toBe(200);
      return OpsResponse.parse(await response.json());
    };
    const first = await post();
    expect(first.results.map((item) => item.error)).toEqual([
      null,
      'bad_request',
      'bad_request',
      'not_found',
      null,
    ]);
    expect(first.results[1]?.opId).toBe('odd');
    expect(published).toEqual([{ type: 'sync', rev: first.rev }]);
    expect(await post()).toEqual(first);
    expect(published).toHaveLength(1);
  });

  /** One operation that fails between two good ones. */
  const failing = (error: Error) => {
    const at = novel(0);
    const tick = (ord: number) => ({
      opId: newId(),
      type: 'read.tick',
      payload: { bookId, chapterIds: [chapterId(ord)] },
      at: AT,
    });
    at.db.prepare('DELETE FROM recaps').run();
    const { enqueue } = at.services.jobs;
    at.services.jobs.enqueue = (owner, input) => {
      if (input.chapterId === chapterId(2)) throw error;
      return enqueue.call(at.services.jobs, owner, input);
    };
    const ops = [tick(1), tick(2), tick(3)];
    const send = () => applyOps(at.services, at.ownerId, ops);
    const read = () => [1, 2, 3].map((ord) => at.row('chapter', chapterId(ord))?.read);
    const repair = () => Object.assign(at.services.jobs, { enqueue });
    return { send, read, repair };
  };

  it('refuses the one operation that the server fails on, and logs it without its content', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { send, read } = failing(new Error('SECRET words of the reader'));
      const { results } = send();
      expect(results.map(({ status, error }) => [status, error])).toEqual([
        ['applied', null],
        ['rejected', 'internal'],
        ['applied', null],
      ]);
      expect(read()).toEqual([true, false, true]);
      expect(send().results).toEqual(results);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls)).toContain('Operation read.tick failed: Error at ');
      expect(String(log.mock.calls)).not.toContain('SECRET');
    } finally {
      log.mockRestore();
    }
  });

  it('refuses nothing while the database cannot write, so that the device sends it again', () => {
    const { send, read, repair } = failing(new Database.SqliteError('full', 'SQLITE_FULL'));
    expect(send).toThrow('full');
    expect(read()).toEqual([true, false, false]);
    repair();
    expect(send().results.map((item) => item.status)).toEqual(['applied', 'applied', 'applied']);
    expect(read()).toEqual([true, true, true]);
  });
});
