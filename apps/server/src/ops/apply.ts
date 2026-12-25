import { readFileSync } from 'node:fs';
import {
  type AnswerBody,
  ApiError,
  BACKDROP_MAX_LENGTH,
  type Id,
  type Op,
  type OpPayload,
  type OpType,
  type RecapBody,
  type Rev,
  type Timestamp,
} from '@epigraph/shared';
import { type Db, nextRev } from '../db/index';
import { setDeps, touchCards } from '../db/visible';
import type { Services } from '../services';
import { tickChapters, untickChapters } from './reads';

interface Context {
  services: Services;
  db: Db;
  ownerId: Id;
  /** When the reader did it, never later than now. */
  at: Timestamp;
  /** One new rev for everything the operation changes. */
  rev(): Rev;
}

type Value = string | number | null;

/** Tables whose rows an operation names by id. */
type Owned = 'chapters' | 'cards' | 'mysteries' | 'images' | 'recaps' | 'questions' | 'notes';
const WITH_DELETED: readonly Owned[] = ['cards', 'mysteries', 'images', 'notes'];

/** Rows that are hidden now count too: a device may send its changes long after the chapter was unticked. */
const find = <R>({ db, ownerId }: Context, table: Owned, columns: string, id: Id): R => {
  const alive = WITH_DELETED.includes(table) ? 'AND deleted_at IS NULL' : '';
  const row = db
    .prepare<[Id, Id], R>(`SELECT ${columns} FROM ${table} WHERE id = ? AND owner_id = ? ${alive}`)
    .get(id, ownerId);
  if (!row) throw new ApiError('not_found');
  return row;
};

const check = (context: Context, table: Owned, id: Id): void => {
  find(context, table, 'id', id);
};

/** Sets columns of one row and gives it the new rev. Column names come from the code below only. */
const update = (
  context: Context,
  table: Owned | 'books' | 'settings',
  id: Id,
  values: Record<string, Value>,
): void => {
  const columns = Object.keys(values).map((column) => `${column} = :${column}, `);
  context.db
    .prepare(`UPDATE ${table} SET ${columns.join('')}rev = :newRev WHERE id = :rowId AND owner_id = :ownerId`)
    .run({ ...values, newRev: context.rev(), rowId: id, ownerId: context.ownerId });
};

/** The client chooses ids of new rows. Reusing one would show or change another row. */
const checkFree = ({ db }: Context, table: 'notes' | 'mysteries' | 'clues', id: Id): void => {
  if (db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new ApiError('conflict');
};

interface BookRow {
  id: Id;
  series_id: Id | null;
  cover_image_id: Id | null;
}

const findBook = ({ db, ownerId }: Context, bookId: Id): BookRow => {
  const book = db
    .prepare<[Id, Id], BookRow>(
      `SELECT id, series_id, cover_image_id FROM books
       WHERE id = ? AND owner_id = ? AND state = 'active' AND deleted_at IS NULL`,
    )
    .get(bookId, ownerId);
  if (!book) throw new ApiError('not_found');
  return book;
};

const checkChapters = (context: Context, bookId: Id, chapterIds: Id[]): void => {
  findBook(context, bookId);
  const wanted = new Set(chapterIds);
  const found = context.db
    .prepare<[Id, string], number>(
      `SELECT count(*) FROM chapters
       WHERE book_id = ? AND included = 1 AND id IN (SELECT value FROM json_each(?))`,
    )
    .pluck()
    .get(bookId, JSON.stringify([...wanted]));
  if (found !== wanted.size) throw new ApiError('not_found');
};

const addMystery = (context: Context, id: Id, bookId: Id, question: string): void => {
  checkFree(context, 'mysteries', id);
  const seriesId = findBook(context, bookId).series_id;
  context.db
    .prepare(
      `INSERT INTO mysteries (id, owner_id, series_id, book_id, question, origin, seen_at, rev, created_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)`,
    )
    .run(
      id,
      context.ownerId,
      seriesId,
      seriesId === null ? bookId : null,
      question,
      context.at,
      context.rev(),
      context.at,
    );
};

interface NewClue {
  id: Id;
  mysteryId: Id;
  chapterId: Id;
  text: string;
  quote: string | null;
  origin: 'ai' | 'user';
}

const addClue = (context: Context, clue: NewClue): void => {
  checkFree(context, 'clues', clue.id);
  context.db
    .prepare(
      `INSERT INTO clues (id, owner_id, mystery_id, chapter_id, text, quote, origin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      clue.id,
      context.ownerId,
      clue.mysteryId,
      clue.chapterId,
      clue.text,
      clue.quote,
      clue.origin,
      context.at,
    );
};

const setAnswerState = (
  context: Context,
  mysteryId: Id,
  answerId: Id,
  state: 'accepted' | 'rejected',
): void => {
  check(context, 'mysteries', mysteryId);
  const { changes } = context.db
    .prepare('UPDATE mystery_answers SET user_state = ? WHERE id = ? AND mystery_id = ? AND owner_id = ?')
    .run(state, answerId, mysteryId, context.ownerId);
  if (changes === 0) throw new ApiError('not_found');
};

const editPicture = (
  context: Context,
  recapId: Id,
  blockId: Id,
  change: { removed: 0 | 1; imageId?: Id },
): void => {
  const body = JSON.parse(find<{ body: string }>(context, 'recaps', 'body', recapId).body) as RecapBody;
  if (!body.blocks.some((block) => block.id === blockId && block.type === 'picture')) {
    throw new ApiError('not_found');
  }
  context.db
    .prepare(
      `INSERT INTO recap_edits (recap_id, block_id, removed, image_id, at)
       VALUES (:recapId, :blockId, :removed, :imageId, :at)
       ON CONFLICT (recap_id, block_id) DO UPDATE
       SET removed = excluded.removed, image_id = coalesce(excluded.image_id, image_id), at = excluded.at`,
    )
    .run({ recapId, blockId, removed: change.removed, imageId: change.imageId ?? null, at: context.at });
  update(context, 'recaps', recapId, {});
};

/** The blurred copy of a picture as the page background. Null when it is missing or too large for the row. */
const backdropOf = ({ db, services }: Context, imageId: Id): string | null => {
  const file = db
    .prepare<[Id], { sha256: string; mime: string }>(
      'SELECT f.sha256, f.mime FROM images i JOIN files f ON f.id = i.blur_file_id WHERE i.id = ?',
    )
    .get(imageId);
  if (!file) return null;
  try {
    const data = readFileSync(services.files.path(file.sha256)).toString('base64');
    const url = `data:${file.mime};base64,${data}`;
    return url.length <= BACKDROP_MAX_LENGTH ? url : null;
  } catch {
    // The page works without a background, and a lost file must not block the outbox of the device.
    return null;
  }
};

const REVEAL: Record<OpPayload<'held.reveal'>['targetType'], Owned> = {
  recap: 'recaps',
  question: 'questions',
  image: 'images',
};

const SEEN: Record<OpPayload<'seen.mark'>['targetType'], Owned> = { card: 'cards', mystery: 'mysteries' };

const handlers: { [T in OpType]: (context: Context, payload: OpPayload<T>) => void } = {
  'read.tick': (context, { bookId, chapterIds }) => {
    checkChapters(context, bookId, chapterIds);
    tickChapters(context.services, context.ownerId, chapterIds, context.at);
  },
  'read.untick': (context, { bookId, chapterIds }) => {
    checkChapters(context, bookId, chapterIds);
    untickChapters(context.services, context.ownerId, chapterIds);
  },
  'read.tick_up_to': (context, { bookId, chapterId }) => {
    checkChapters(context, bookId, [chapterId]);
    const chapterIds = context.db
      .prepare<[Id, Id], Id>(
        `SELECT id FROM chapters WHERE book_id = ? AND included = 1
         AND ord <= (SELECT ord FROM chapters WHERE id = ?)`,
      )
      .pluck()
      .all(bookId, chapterId);
    tickChapters(context.services, context.ownerId, chapterIds, context.at);
  },

  'card.edit_summary': (context, { cardId, summary }) => {
    check(context, 'cards', cardId);
    update(context, 'cards', cardId, { user_summary: summary });
  },
  'card.edit_name': (context, { cardId, name }) => {
    check(context, 'cards', cardId);
    update(context, 'cards', cardId, { user_name: name });
    // A card without a visible name of its own appears with the name of the reader.
    touchCards(context.db, context.ownerId, [cardId], context.rev());
  },
  'card.edit_aliases': (context, { cardId, aliases }) => {
    check(context, 'cards', cardId);
    update(context, 'cards', cardId, { user_aliases: aliases && JSON.stringify(aliases) });
  },
  'card.set_hero': (context, { cardId, imageId }) => {
    check(context, 'cards', cardId);
    if (imageId !== null) {
      check(context, 'images', imageId);
      context.db
        .prepare(
          "INSERT OR IGNORE INTO card_images (card_id, image_id, role, created_at) VALUES (?, ?, 'gallery', ?)",
        )
        .run(cardId, imageId, context.at);
    }
    update(context, 'cards', cardId, {
      user_hero_image_id: imageId,
      user_hero_removed: imageId === null ? 1 : 0,
    });
  },
  'book.set_hero': (context, { bookId, imageId }) => {
    const book = findBook(context, bookId);
    if (imageId !== null) check(context, 'images', imageId);
    const shown = imageId ?? book.cover_image_id;
    update(context, 'books', bookId, {
      user_hero_image_id: imageId,
      palette: shown && find<{ palette: string | null }>(context, 'images', 'palette', shown).palette,
      backdrop: shown && backdropOf(context, shown),
    });
  },

  'note.add': (context, { noteId, bookId, targetType, targetId, text }) => {
    checkFree(context, 'notes', noteId);
    findBook(context, bookId);
    if (targetType === 'book') findBook(context, targetId);
    if (targetType === 'chapter') check(context, 'chapters', targetId);
    if (targetType === 'card') check(context, 'cards', targetId);
    if (targetType === 'mystery') check(context, 'mysteries', targetId);
    context.db
      .prepare(
        `INSERT INTO notes (id, owner_id, book_id, target_type, target_id, text, created_at, updated_at, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        noteId,
        context.ownerId,
        bookId,
        targetType,
        targetId,
        text,
        context.at,
        context.at,
        context.rev(),
      );
  },
  'note.edit': (context, { noteId, text }) => {
    check(context, 'notes', noteId);
    update(context, 'notes', noteId, { text, updated_at: context.at });
  },
  'note.delete': (context, { noteId }) => {
    check(context, 'notes', noteId);
    update(context, 'notes', noteId, { deleted_at: context.at });
  },

  'mystery.add': (context, { mysteryId, bookId, question, cardIds }) => {
    for (const cardId of cardIds) check(context, 'cards', cardId);
    addMystery(context, mysteryId, bookId, question);
    const link = context.db.prepare(
      'INSERT OR IGNORE INTO mystery_cards (mystery_id, card_id) VALUES (?, ?)',
    );
    for (const cardId of cardIds) link.run(mysteryId, cardId);
  },
  'mystery.edit_question': (context, { mysteryId, question }) => {
    const { origin } = find<{ origin: string }>(context, 'mysteries', 'origin', mysteryId);
    if (origin !== 'user') throw new ApiError('not_allowed');
    update(context, 'mysteries', mysteryId, { question });
  },
  'mystery.delete': (context, { mysteryId }) => {
    check(context, 'mysteries', mysteryId);
    update(context, 'mysteries', mysteryId, { deleted_at: context.at });
    // Questions that were saved as this mystery stop pointing to it.
    context.db
      .prepare('UPDATE questions SET rev = ? WHERE mystery_id = ? AND owner_id = ?')
      .run(context.rev(), mysteryId, context.ownerId);
  },
  'mystery.write_theory': (context, { mysteryId, theory }) => {
    check(context, 'mysteries', mysteryId);
    update(context, 'mysteries', mysteryId, { user_theory: theory });
  },
  'mystery.set_status': (context, { mysteryId, status, answer }) => {
    check(context, 'mysteries', mysteryId);
    update(context, 'mysteries', mysteryId, {
      user_status: status,
      user_answer: status === 'solved' ? answer : null,
    });
  },
  'mystery.accept_answer': (context, { mysteryId, answerId }) => {
    setAnswerState(context, mysteryId, answerId, 'accepted');
    // From now on the answer decides, so that unticking its chapter opens the mystery again.
    update(context, 'mysteries', mysteryId, { user_status: null });
  },
  'mystery.reject_answer': (context, { mysteryId, answerId }) => {
    setAnswerState(context, mysteryId, answerId, 'rejected');
    update(context, 'mysteries', mysteryId, {});
  },
  'clue.add': (context, { clueId, mysteryId, chapterId, text, quote }) => {
    check(context, 'mysteries', mysteryId);
    check(context, 'chapters', chapterId);
    addClue(context, { id: clueId, mysteryId, chapterId, text, quote, origin: 'user' });
    update(context, 'mysteries', mysteryId, {});
  },
  'clue.delete': (context, { mysteryId, clueId }) => {
    check(context, 'mysteries', mysteryId);
    const clue = context.db
      .prepare<[Id, Id, Id], { origin: string }>(
        'SELECT origin FROM clues WHERE id = ? AND mystery_id = ? AND owner_id = ? AND deleted_at IS NULL',
      )
      .get(clueId, mysteryId, context.ownerId);
    if (!clue) throw new ApiError('not_found');
    if (clue.origin !== 'user') throw new ApiError('not_allowed');
    context.db.prepare('UPDATE clues SET deleted_at = ? WHERE id = ?').run(context.at, clueId);
    update(context, 'mysteries', mysteryId, {});
  },

  'question.save_as_mystery': (context, { questionId, mysteryId, clueIds }) => {
    const question = find<{
      book_id: Id;
      text: string;
      state: string;
      answer: string | null;
      user_revealed_at: string | null;
      taken: 0 | 1;
    }>(
      context,
      'questions',
      `book_id, text, state, answer, user_revealed_at,
       EXISTS (SELECT 1 FROM mysteries m WHERE m.id = mystery_id AND m.deleted_at IS NULL) AS taken`,
      questionId,
    );
    if (question.taken === 1) throw new ApiError('conflict');
    if (question.state === 'held' && question.user_revealed_at === null) throw new ApiError('content_hidden');
    const answer = question.answer === null ? null : (JSON.parse(question.answer) as AnswerBody);
    if (answer?.kind !== 'not_revealed' || answer.clues.length !== clueIds.length) {
      throw new ApiError('bad_request');
    }
    addMystery(context, mysteryId, question.book_id, question.text);
    for (const [index, { chapterId, quote }] of answer.clues.entries()) {
      const id = clueIds[index] ?? '';
      addClue(context, { id, mysteryId, chapterId, text: quote, quote, origin: 'ai' });
      setDeps(context.db, 'clue', id, [chapterId]);
    }
    update(context, 'questions', questionId, { mystery_id: mysteryId });
  },

  'recap.remove_picture': (context, { recapId, blockId }) =>
    editPicture(context, recapId, blockId, { removed: 1 }),
  'recap.restore_picture': (context, { recapId, blockId }) =>
    editPicture(context, recapId, blockId, { removed: 0 }),
  'recap.set_picture': (context, { recapId, blockId, imageId }) => {
    check(context, 'images', imageId);
    editPicture(context, recapId, blockId, { removed: 0, imageId });
  },

  'held.reveal': (context, { targetType, targetId }) => {
    check(context, REVEAL[targetType], targetId);
    update(context, REVEAL[targetType], targetId, { user_revealed_at: context.at });
    if (targetType === 'recap') {
      context.db
        .prepare(
          `UPDATE chapters SET recap_state = 'ready', rev = ?
           WHERE recap_state = 'held' AND id = (SELECT chapter_id FROM recaps WHERE id = ?)`,
        )
        .run(context.rev(), targetId);
    }
    if (targetType === 'image') {
      context.db
        .prepare('UPDATE books SET rev = ? WHERE owner_id = ? AND ? IN (user_hero_image_id, cover_image_id)')
        .run(context.rev(), context.ownerId, targetId);
    }
  },

  'seen.mark': (context, { targetType, targetIds }) => {
    context.db
      .prepare(
        `UPDATE ${SEEN[targetType]} SET seen_at = :at, rev = :rev
         WHERE owner_id = :ownerId AND id IN (SELECT value FROM json_each(:ids))
           AND (seen_at IS NULL OR seen_at < :at)`,
      )
      .run({ at: context.at, rev: context.rev(), ownerId: context.ownerId, ids: JSON.stringify(targetIds) });
  },
  'position.dismiss': (context, { bookId }) => {
    findBook(context, bookId);
    context.db
      .prepare(
        'UPDATE kosync_progress SET dismissed = 1, rev = ? WHERE owner_id = ? AND book_id = ? AND dismissed = 0',
      )
      .run(context.rev(), context.ownerId, bookId);
  },
  'settings.update': (context, { showUnreadTitles }) => {
    if (showUnreadTitles === undefined) return;
    const { db, ownerId } = context;
    db.prepare('UPDATE settings SET show_unread_titles = ?, rev = ? WHERE owner_id = ?').run(
      showUnreadTitles ? 1 : 0,
      context.rev(),
      ownerId,
    );
    db.prepare('UPDATE chapters SET rev = ? WHERE owner_id = ?').run(context.rev(), ownerId);
  },
};

/** Runs one operation inside the transaction of the caller. Throws `ApiError` when it is not allowed. */
export const applyOp = (services: Services, ownerId: Id, op: Op): void => {
  const { db } = services;
  let rev: Rev | null = null;
  const context: Context = {
    services,
    db,
    ownerId,
    // Clocks of devices can be ahead, and a time in the future would hide later updates.
    at: new Date(Math.min(Date.parse(op.at), Date.now())).toISOString(),
    rev: () => {
      rev ??= nextRev(db, ownerId);
      return rev;
    },
  };
  // The schema of `Op` ties the payload to the type, which TypeScript cannot follow through the lookup.
  const handler = handlers[op.type] as (context: Context, payload: Op['payload']) => void;
  handler(context, op.payload);
};
