import { readFileSync } from 'node:fs';
import {
  type AnswerBody,
  ApiError,
  BACKDROP_MAX_LENGTH,
  type Id,
  newId,
  normalizeText,
  type Op,
  type OpPayload,
  type OpType,
  type RecapBody,
  type Rev,
  type Timestamp,
} from '@epigraph/shared';
import { type Db, nextRev } from '../db/index';
import { setDeps, touchCards, touchChapterDependents, visibleRow } from '../db/visible';
import { holdsHiddenNameSql, visibleSummarySql } from '../db/visible-sql';
import { saveRating } from '../pictures/ratings';
import type { Services } from '../services';
import { tickChapters, untickChapters } from './reads';

/**
 * Operations that replace something the reader set, with the id of what they change. Devices send their
 * changes when they are online again, so the last one to arrive is not always the last one the reader made.
 * Notes and theories are long texts and are not in this list, see `replaceText`.
 */
const REPLACES: { [T in OpType]?: (payload: OpPayload<T>) => Id } = {
  'card.edit_summary': ({ cardId }) => cardId,
  'card.edit_name': ({ cardId }) => cardId,
  'card.edit_aliases': ({ cardId }) => cardId,
  'mystery.edit_question': ({ mysteryId }) => mysteryId,
  'mystery.set_status': ({ mysteryId }) => mysteryId,
  'picture.rate': ({ imageId }) => imageId,
  'place.save': ({ bookId }) => bookId,
};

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
type Owned = 'chapters' | 'cards' | 'mysteries' | 'images' | 'recaps' | 'questions' | 'notes' | 'bookmarks';
const WITH_DELETED: readonly Owned[] = ['cards', 'mysteries', 'images', 'notes', 'bookmarks'];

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
const checkFree = ({ db }: Context, table: 'notes' | 'mysteries' | 'clues' | 'bookmarks', id: Id): void => {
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

const checkChapterOf = (context: Context, chapterId: Id, bookId: Id): void => {
  const chapter = find<{ book_id: Id }>(context, 'chapters', 'book_id', chapterId);
  if (chapter.book_id !== bookId) throw new ApiError('not_found');
};

/** Remembers a change and returns true, or false when the reader has made a later one already. */
const isLatest = ({ db, ownerId, at }: Context, change: OpType, targetId: Id): boolean =>
  db
    .prepare(
      `INSERT INTO last_changes (owner_id, change, target_id, at) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET at = excluded.at WHERE excluded.at >= at`,
    )
    .run(ownerId, change, targetId, at).changes > 0;

/**
 * Decides which of two texts a note or a theory shows, and gives back the one that would be lost. An editor
 * says from which text it started (`was`). When that is the stored one, nobody else changed it meanwhile.
 */
const replaceText = (
  context: Context,
  type: 'note.edit' | 'mystery.write_theory',
  id: Id,
  { stored, next, was }: { stored: string | null; next: string | null; was: string | null | undefined },
): { shown: string | null; lost: string | null } => {
  const isNewer = isLatest(context, type, id);
  if (stored === next) return { shown: next, lost: null };
  const knewStored = was === undefined ? isNewer : (was?.trim() || null) === stored;
  if (knewStored) return { shown: next, lost: null };
  return isNewer ? { shown: next, lost: stored } : { shown: stored, lost: next };
};

const insertNote = (
  context: Context,
  note: Pick<OpPayload<'note.add'>, 'noteId' | 'bookId' | 'targetType' | 'targetId' | 'text'>,
): void => {
  context.db
    .prepare(
      `INSERT INTO notes (id, owner_id, book_id, target_type, target_id, text, created_at, updated_at, rev)
       VALUES (:noteId, :ownerId, :bookId, :targetType, :targetId, :text, :at, :at, :rev)`,
    )
    .run({ ...note, ownerId: context.ownerId, at: context.at, rev: context.rev() });
};

/**
 * Ticks what the reader did not untick later. A device sends its ticks when it is online again, and showing a
 * chapter that was unticked meanwhile is worse than asking for the tick once more.
 */
const tick = (context: Context, chapterIds: Id[]): void => {
  const { db, ownerId, at, services } = context;
  const refused = new Set(
    db
      .prepare<[Id, string, string], Id>(
        `SELECT target_id FROM last_changes WHERE owner_id = ? AND change = 'read.untick'
           AND target_id IN (SELECT value FROM json_each(?)) AND at > ?`,
      )
      .pluck()
      .all(ownerId, JSON.stringify(chapterIds), at),
  );
  tickChapters(
    services,
    ownerId,
    chapterIds.filter((id) => !refused.has(id)),
    at,
  );
  // The device shows these as read until it gets their rows again.
  if (refused.size > 0) touchChapterDependents(db, ownerId, [...refused], context.rev());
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

/** A mystery of a series has no book of its own. Then it is the latest book that the reader has begun. */
const bookOfMystery = ({ db, ownerId }: Context, mysteryId: Id): Id => {
  const bookId = db
    .prepare<[Id, Id], Id>(
      `SELECT b.id FROM mysteries m
       JOIN books b ON b.owner_id = m.owner_id AND (b.id = m.book_id OR b.series_id = m.series_id)
       WHERE m.id = ? AND m.owner_id = ? AND b.state = 'active' AND b.deleted_at IS NULL
       ORDER BY EXISTS (
         SELECT 1 FROM reads r JOIN chapters ch ON ch.id = r.chapter_id WHERE ch.book_id = b.id
       ) DESC, b.series_place DESC LIMIT 1`,
    )
    .pluck()
    .get(mysteryId, ownerId);
  if (!bookId) throw new ApiError('not_found');
  return bookId;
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
  // Another chapter may have given the same answer. The reader sees only one of them.
  const texts = context.db
    .prepare<[Id], { id: Id; text: string }>('SELECT id, text FROM mystery_answers WHERE mystery_id = ?')
    .all(mysteryId);
  const own = normalizeText(texts.find(({ id }) => id === answerId)?.text ?? '');
  const save = context.db.prepare('UPDATE mystery_answers SET user_state = ? WHERE id = ?');
  for (const { id, text } of texts) if (normalizeText(text) === own) save.run(state, id);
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

/**
 * A liked picture counts as the choice of the reader, which the app never replaces by itself. Without the like the
 * card shows the same picture, but a better one may take its place.
 */
const keepOnCard = (context: Context, cardId: Id, imageId: Id, isLiked: boolean): void => {
  const { db, ownerId } = context;
  check(context, 'cards', cardId);
  if (visibleRow(db, ownerId, 'card', cardId)?.data.heroImageId !== imageId) return;
  const own = db.prepare<[Id], Id | null>('SELECT hero_image_id FROM cards WHERE id = ?').pluck().get(cardId);
  if (isLiked) update(context, 'cards', cardId, { user_hero_image_id: imageId, user_hero_removed: 0 });
  else if (own === imageId) update(context, 'cards', cardId, { user_hero_image_id: null });
};

const keepInRecap = (
  context: Context,
  { recapId, blockId }: { recapId: Id; blockId: Id },
  imageId: Id,
  isLiked: boolean,
): void => {
  const shown = visibleRow(context.db, context.ownerId, 'recap', recapId)?.data.body?.blocks.find(
    ({ id }) => id === blockId,
  );
  if (shown?.type !== 'picture' || shown.imageId !== imageId) return;
  if (isLiked) {
    editPicture(context, recapId, blockId, { removed: 0, imageId });
    return;
  }
  const body = JSON.parse(find<{ body: string }>(context, 'recaps', 'body', recapId).body) as RecapBody;
  const own = body.blocks.find(({ id }) => id === blockId);
  if (own?.type !== 'picture' || own.imageId !== imageId) return;
  context.db.prepare('DELETE FROM recap_edits WHERE recap_id = ? AND block_id = ?').run(recapId, blockId);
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
    tick(context, chapterIds);
  },
  'read.untick': (context, { bookId, chapterIds }) => {
    checkChapters(context, bookId, chapterIds);
    // Never refused, however old it is: hiding too much does no harm.
    for (const id of chapterIds) isLatest(context, 'read.untick', id);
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
    tick(context, chapterIds);
  },

  'card.edit_summary': (context, { cardId, summary, chapterIds }) => {
    check(context, 'cards', cardId);
    const { db, ownerId } = context;
    // A text that is hidden now stays, and comes back with its chapters.
    const replaced = db
      .prepare<[{ cardId: Id; ownerId: Id }], Id>(
        `SELECT s.id FROM card_summaries s
         WHERE s.card_id = :cardId AND s.origin = 'user' AND ${visibleSummarySql('s')}`,
      )
      .pluck()
      .all({ cardId, ownerId });
    for (const id of replaced) {
      db.prepare('DELETE FROM card_summaries WHERE id = ?').run(id);
      setDeps(db, 'card_summary', id, []);
    }
    if (summary !== null) {
      const id = newId();
      const needed = db
        .prepare<[{ cardId: Id; ownerId: Id; ids: string | null }], Id>(
          // A device that does not tell the chapters may have shown any summary of the card.
          `SELECT ch.id FROM chapters ch WHERE ch.owner_id = :ownerId AND CASE WHEN :ids IS NULL
             THEN EXISTS (
               SELECT 1 FROM card_summaries s
               JOIN deps d ON d.entity = 'card_summary' AND d.entity_id = s.id AND d.chapter_id = ch.id
               WHERE s.card_id = :cardId
             )
             ELSE ch.id IN (SELECT value FROM json_each(:ids)) END`,
        )
        .pluck()
        .all({ cardId, ownerId, ids: chapterIds ? JSON.stringify(chapterIds) : null });
      db.prepare(
        `INSERT INTO card_summaries (id, owner_id, card_id, text, origin, created_at)
         VALUES (?, ?, ?, ?, 'user', ?)`,
      ).run(id, ownerId, cardId, summary, context.at);
      setDeps(db, 'card_summary', id, needed);
    }
    update(context, 'cards', cardId, {});
  },
  'card.edit_name': (context, { cardId, name }) => {
    check(context, 'cards', cardId);
    update(context, 'cards', cardId, { user_name: name });
    // A card without a visible name of its own appears with the name of the reader.
    touchCards(context.db, context.ownerId, [cardId], context.rev());
  },
  'card.edit_aliases': (context, { cardId, aliases }) => {
    check(context, 'cards', cardId);
    // The form did not show the names that are hidden now, so their absence does not mean that they were removed.
    const hidden = context.db
      .prepare<[{ cardId: Id; ownerId: Id }], string>(
        `SELECT a.value FROM cards c, json_each(c.user_aliases) a
         WHERE c.id = :cardId AND ${holdsHiddenNameSql('a.value', 'c')} ORDER BY a.key`,
      )
      .pluck()
      .all({ cardId, ownerId: context.ownerId });
    update(context, 'cards', cardId, {
      user_aliases: aliases && JSON.stringify([...new Set([...aliases, ...hidden])]),
    });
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
    insertNote(context, { noteId, bookId, targetType, targetId, text });
  },
  'note.edit': (context, { noteId, text, was }) => {
    const note = find<{
      text: string;
      bookId: Id;
      targetType: OpPayload<'note.add'>['targetType'];
      targetId: Id;
    }>(context, 'notes', 'text, book_id AS bookId, target_type AS targetType, target_id AS targetId', noteId);
    const { shown, lost } = replaceText(context, 'note.edit', noteId, { stored: note.text, next: text, was });
    if (shown === text) update(context, 'notes', noteId, { text, updated_at: context.at });
    if (lost !== null) insertNote(context, { ...note, noteId: newId(), text: lost });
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
  'mystery.write_theory': (context, { mysteryId, theory, was }) => {
    const { stored } = find<{ stored: string | null }>(
      context,
      'mysteries',
      'user_theory AS stored',
      mysteryId,
    );
    const { shown, lost } = replaceText(context, 'mystery.write_theory', mysteryId, {
      stored,
      next: theory,
      was,
    });
    update(context, 'mysteries', mysteryId, { user_theory: shown });
    if (lost !== null) {
      insertNote(context, {
        noteId: newId(),
        bookId: bookOfMystery(context, mysteryId),
        targetType: 'mystery',
        targetId: mysteryId,
        text: lost,
      });
    }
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
      mystery_id: Id | null;
    }>(context, 'questions', 'book_id, text, state, answer, user_revealed_at, mystery_id', questionId);
    // The reader is not told about a mystery that is hidden now, so the new one takes its place.
    if (
      question.mystery_id !== null &&
      visibleRow(context.db, context.ownerId, 'mystery', question.mystery_id)
    ) {
      throw new ApiError('conflict');
    }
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

  'picture.rate': (context, { imageId, target, liked, faults, note }) => {
    check(context, 'images', imageId);
    const { db, ownerId, at } = context;
    // Words that came with a request for a new picture are no operation, but a late one may not undo them either.
    const isLate = db
      .prepare('SELECT 1 FROM picture_ratings WHERE image_id = ? AND rated_at > ?')
      .get(imageId, at);
    if (isLate) return;
    if (liked === null) db.prepare('DELETE FROM picture_ratings WHERE image_id = ?').run(imageId);
    else saveRating(db, ownerId, { imageId, target, liked, faults, note, at });
    update(context, 'images', imageId, {});
    if (target.type === 'card') keepOnCard(context, target.cardId, imageId, liked === true);
    if (target.type === 'recap_block') keepInRecap(context, target, imageId, liked === true);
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
  'place.save': (context, { bookId, chapterId, offset, share, deviceId, deviceName }) => {
    findBook(context, bookId);
    checkChapterOf(context, chapterId, bookId);
    context.db
      .prepare(
        `INSERT INTO reading_places (id, owner_id, book_id, chapter_id, offset, share, device_id, device_name, at, rev)
         VALUES (:bookId, :ownerId, :bookId, :chapterId, :offset, :share, :deviceId, :deviceName, :at, :rev)
         ON CONFLICT (id) DO UPDATE SET chapter_id = :chapterId, offset = :offset, share = :share,
           device_id = :deviceId, device_name = :deviceName, at = :at, rev = :rev`,
      )
      .run({
        bookId,
        chapterId,
        offset,
        share,
        deviceId,
        deviceName,
        ownerId: context.ownerId,
        at: context.at,
        rev: context.rev(),
      });
  },
  'bookmark.add': (context, { bookmarkId, bookId, chapterId, offset, text }) => {
    checkFree(context, 'bookmarks', bookmarkId);
    findBook(context, bookId);
    checkChapterOf(context, chapterId, bookId);
    context.db
      .prepare(
        `INSERT INTO bookmarks (id, owner_id, book_id, chapter_id, offset, text, created_at, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(bookmarkId, context.ownerId, bookId, chapterId, offset, text, context.at, context.rev());
  },
  'bookmark.delete': (context, { bookmarkId }) => {
    check(context, 'bookmarks', bookmarkId);
    update(context, 'bookmarks', bookmarkId, { deleted_at: context.at });
  },
  'settings.update': (context, { showUnreadTitles, pictures }) => {
    const { db, ownerId } = context;
    if (pictures !== undefined) {
      db.prepare('UPDATE settings SET pictures = ?, rev = ? WHERE owner_id = ?').run(
        pictures,
        context.rev(),
        ownerId,
      );
    }
    if (showUnreadTitles === undefined) return;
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
  const targetOf = REPLACES[op.type] as ((payload: Op['payload']) => Id) | undefined;
  if (targetOf && !isLatest(context, op.type, targetOf(op.payload))) return;
  handler(context, op.payload);
};
