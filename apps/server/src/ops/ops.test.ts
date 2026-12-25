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
import { afterAll, describe, expect, it } from 'vitest';
import { currentRev, nextRev } from '../db/index';
import { changedRows, setDeps, visibleIds, visibleRow } from '../db/visible';
import { insertRow, storeTinyNovel } from '../db/visible-fixture';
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
    expect(services.jobs.added).toEqual([]);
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

    const addAnswer = () => {
      const id = newId();
      insertRow(db, 'mystery_answers', {
        id,
        owner_id: ownerId,
        mystery_id: mysteryId,
        text: 'An answer',
        sources: JSON.stringify([{ chapterId: chapterId(6), quote: 'A quote' }]),
        created_at: AT,
      });
      setDeps(db, 'mystery_answer', id, [chapterId(6)]);
      return id;
    };
    const [good, bad] = [addAnswer(), addAnswer()];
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

  it('rolls back and reports a fault of the server, so that the device sends it again', () => {
    const { db, services, ownerId } = novel(0);
    const op = {
      opId: newId(),
      type: 'read.tick',
      payload: { bookId, chapterIds: [chapterId(1)] },
      at: AT,
    };
    db.prepare('DELETE FROM recaps WHERE chapter_id = ?').run(chapterId(1));
    const { enqueue } = services.jobs;
    services.jobs.enqueue = () => {
      throw new Error('disk full');
    };
    expect(() => applyOps(services, ownerId, [op])).toThrow('disk full');
    expect(db.prepare('SELECT count(*) FROM reads WHERE chapter_id = ?').pluck().get(chapterId(1))).toBe(0);
    services.jobs.enqueue = enqueue;
    expect(applyOps(services, ownerId, [op]).results[0]).toMatchObject({ status: 'applied', error: null });
  });
});
