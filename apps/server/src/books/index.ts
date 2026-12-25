import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import {
  ApiError,
  api,
  type BookDraft,
  type ChapterKind,
  type ConfirmBook,
  type Id,
  newId,
  now,
  type Palette,
} from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { touchChapterDependents } from '../db/visible';
import { kosyncDocument, type ParsedEpub, parseEpub } from '../epub/index';
import { type App, route } from '../http/route';
import { linkPositions } from '../kosync/index';
import { untickChapters } from '../ops/reads';
import { describePicture, storeImage } from '../pictures/index';
import type { Services } from '../services';
import { toPassages } from './passages';
import { receiveUpload } from './upload';

interface BookRow {
  id: Id;
  state: 'draft' | 'active';
  title: string;
  author: string | null;
  suggested_series: string | null;
  suggested_series_number: number | null;
  cover_image_id: Id | null;
}

interface ChapterRow {
  id: Id;
  book_id: Id;
  ord: number;
  kind: ChapterKind;
  number: number | null;
  title: string | null;
  part_ord: number | null;
  part_title: string | null;
  included: number;
  title_revealed: number;
  words: number;
}

const CHAPTER_COLUMNS =
  'id, book_id, ord, kind, number, title, part_ord, part_title, included, title_revealed, words';

const findBook = (db: Db, ownerId: Id, bookId: Id): BookRow => {
  const book = db
    .prepare<[Id, Id], BookRow>(
      `SELECT id, state, title, author, suggested_series, suggested_series_number, cover_image_id
       FROM books WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`,
    )
    .get(bookId, ownerId);
  if (!book) throw new ApiError('not_found');
  return book;
};

const findDraft = (db: Db, ownerId: Id, bookId: Id): BookRow => {
  const book = findBook(db, ownerId, bookId);
  if (book.state !== 'draft') throw new ApiError('conflict');
  return book;
};

const chaptersOf = (db: Db, ownerId: Id, bookId: Id): ChapterRow[] =>
  db
    .prepare<[Id, Id], ChapterRow>(
      `SELECT ${CHAPTER_COLUMNS} FROM chapters WHERE book_id = ? AND owner_id = ? ORDER BY ord`,
    )
    .all(bookId, ownerId);

const showsUnreadTitles = (db: Db, ownerId: Id): boolean =>
  db.prepare('SELECT show_unread_titles FROM settings WHERE owner_id = ?').pluck().get(ownerId) === 1;

export const getDraft = (
  services: Services,
  ownerId: Id,
  bookId: Id,
  /** Chapters the reader says they have read, by `ord`. */
  read: ReadonlySet<number> = new Set(),
): BookDraft => {
  const { db } = services;
  const book = findDraft(db, ownerId, bookId);
  const rows = chaptersOf(db, ownerId, bookId);
  const showAll = showsUnreadTitles(db, ownerId);
  // Asking for one title of a part also shows the name of that part.
  const isOpen = (row: ChapterRow) => row.title_revealed === 1 || read.has(row.ord);
  const openParts = new Set(rows.filter(isOpen).map((row) => row.part_ord));
  const cover = db
    .prepare<
      [Id | null, Id],
      {
        id: Id;
        blur_file_id: Id;
        thumb_file_id: Id;
        screen_file_id: Id;
        original_file_id: Id;
        width: number;
        height: number;
      }
    >(
      `SELECT id, blur_file_id, thumb_file_id, screen_file_id, original_file_id, width, height
       FROM images WHERE id = ? AND owner_id = ?`,
    )
    .get(book.cover_image_id, ownerId);

  return {
    id: book.id,
    title: book.title,
    author: book.author,
    cover: cover
      ? {
          imageId: cover.id,
          files: {
            blur: cover.blur_file_id,
            thumb: cover.thumb_file_id,
            screen: cover.screen_file_id,
            original: cover.original_file_id,
          },
          width: cover.width,
          height: cover.height,
        }
      : null,
    suggestedSeries:
      book.suggested_series === null
        ? null
        : { name: book.suggested_series, number: book.suggested_series_number },
    chapters: rows.map((row) => {
      const showTitle = showAll || isOpen(row);
      const showPart = row.part_ord === null || showAll || openParts.has(row.part_ord);
      return {
        id: row.id,
        ord: row.ord,
        kind: row.kind,
        number: row.number,
        title: showTitle ? row.title : null,
        titleHidden: !showTitle && row.title !== null,
        part: row.part_ord,
        partTitle: showPart ? row.part_title : null,
        partTitleHidden: !showPart && row.part_title !== null,
        words: row.words,
        included: row.included === 1,
      };
    }),
  };
};

const sha256Of = async (path: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
};

/** The draft of the same file is answered again. A book in the library throws book_exists. */
const existing = (services: Services, ownerId: Id, sha256: string): BookDraft | null => {
  const book = services.db
    .prepare<[Id, string], { id: Id; state: string }>(
      'SELECT id, state FROM books WHERE owner_id = ? AND file_sha256 = ? AND deleted_at IS NULL',
    )
    .get(ownerId, sha256);
  if (!book) return null;
  if (book.state === 'draft') return getDraft(services, ownerId, book.id);
  throw new ApiError('book_exists', undefined, { bookId: book.id });
};

const insertDraft = (
  db: Db,
  ownerId: Id,
  book: {
    id: Id;
    title: string;
    fileId: Id;
    sha256: string;
    kosync: string;
    epub: ParsedEpub;
  },
): void => {
  const { epub } = book;
  const rev = nextRev(db, ownerId);
  db.prepare(
    `INSERT INTO books (id, owner_id, state, title, author, language, file_id, file_sha256, kosync_document,
       suggested_series, suggested_series_number, rev, created_at)
     VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    book.id,
    ownerId,
    book.title,
    epub.author,
    epub.language,
    book.fileId,
    book.sha256,
    book.kosync,
    epub.series?.name ?? null,
    epub.series?.number ?? null,
    rev,
    now(),
  );
  const chapter = db.prepare(
    `INSERT INTO chapters (id, owner_id, book_id, ord, kind, number, title, part_ord, part_title, included,
       words, spine_index, anchor, rev, text)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const passage = db.prepare(
    'INSERT INTO passages (owner_id, book_id, chapter_id, ord, text) VALUES (?, ?, ?, ?, ?)',
  );
  for (const parsed of epub.chapters) {
    const id = newId();
    chapter.run(
      id,
      ownerId,
      book.id,
      parsed.ord,
      parsed.kind,
      parsed.number,
      parsed.title,
      parsed.part,
      parsed.partTitle,
      parsed.included ? 1 : 0,
      parsed.words,
      parsed.spineIndex,
      parsed.anchor,
      rev,
      parsed.text,
    );
    for (const [ord, text] of toPassages(parsed.text).entries()) {
      passage.run(ownerId, book.id, id, ord, text);
    }
  }
};

/** A book without a usable cover is still a book. */
const storeCover = async (services: Services, ownerId: Id, bookId: Id, epub: ParsedEpub): Promise<void> => {
  const cover = epub.images.find((image) => image.isCover);
  if (!cover) return;
  let imageId: Id;
  let look: { palette: Palette; backdrop: string };
  try {
    look = await describePicture(cover.data);
    imageId = await storeImage(services, ownerId, {
      bookId,
      origin: 'book',
      data: cover.data,
      alwaysVisible: true,
      doubtful: false,
      chapterId: null,
      deps: [],
      description: null,
      artist: null,
      sourceName: null,
      sourceUrl: null,
    });
  } catch (error) {
    console.error('The cover could not be stored', error);
    return;
  }
  services.db
    .prepare('UPDATE books SET cover_image_id = ?, palette = ?, backdrop = ? WHERE id = ? AND owner_id = ?')
    .run(imageId, JSON.stringify(look.palette), look.backdrop, bookId, ownerId);
};

const titleFromName = (fileName: string): string =>
  fileName
    .replace(/\.epub$/i, '')
    .trim()
    .slice(0, 500) || 'Untitled';

/**
 * Reads the file, stores it and creates a draft with hidden titles. The cover is stored at once, because the
 * chapter check shows it. Other pictures wait for the `book_images` job. Throws book_exists with the book id.
 * The temporary file is gone afterwards, whatever happens.
 */
export const importBook = async (
  services: Services,
  ownerId: Id,
  upload: { tempPath: string; fileName: string },
): Promise<BookDraft> => {
  const { db, files } = services;
  try {
    const sha256 = await sha256Of(upload.tempPath);
    const known = existing(services, ownerId, sha256);
    if (known) return known;

    const kosync = await kosyncDocument(upload.tempPath);
    const epub = await parseEpub(upload.tempPath);
    const file = await files.put(db, ownerId, { tempPath: upload.tempPath }, 'application/epub+zip');
    const bookId = newId();
    // The same file may have arrived twice at the same time.
    const raced = transact(db, () => {
      const other = existing(services, ownerId, sha256);
      if (other) return other;
      const title = epub.title || titleFromName(upload.fileName);
      insertDraft(db, ownerId, { id: bookId, title, fileId: file.id, sha256, kosync, epub });
      return null;
    });
    if (raced) return raced;
    await storeCover(services, ownerId, bookId, epub);
    return getDraft(services, ownerId, bookId);
  } finally {
    await rm(upload.tempPath, { force: true });
  }
};

/** The id of the chosen series, which is created when its name is new. */
const chooseSeries = (db: Db, ownerId: Id, choice: ConfirmBook['series'], rev: number): Id | null => {
  if (choice.kind === 'none') return null;
  if (choice.kind === 'existing') {
    const found = db
      .prepare('SELECT 1 FROM series WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(choice.seriesId, ownerId);
    if (!found) throw new ApiError('not_found');
    return choice.seriesId;
  }
  const same = db
    .prepare<[Id, string], Id>(
      'SELECT id FROM series WHERE owner_id = ? AND name = ? COLLATE NOCASE AND deleted_at IS NULL',
    )
    .pluck()
    .get(ownerId, choice.name);
  if (same) return same;
  const id = newId();
  db.prepare('INSERT INTO series (id, owner_id, name, rev, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    ownerId,
    choice.name,
    rev,
    now(),
  );
  return id;
};

/** Applies the corrections, sets the series, activates the book and ticks the chapters. */
export const confirmBook = (services: Services, ownerId: Id, bookId: Id, input: ConfirmBook): void => {
  const { db, jobs, events } = services;
  const rev = transact(db, () => {
    findDraft(db, ownerId, bookId);
    const chapters = new Map(chaptersOf(db, ownerId, bookId).map((row) => [row.id, row]));
    const own = (id: Id): ChapterRow => {
      const row = chapters.get(id);
      if (!row) throw new ApiError('bad_request', 'A chapter does not belong to this book.');
      return row;
    };
    for (const correction of input.corrections) {
      const row = own(correction.chapterId);
      row.kind = correction.kind ?? row.kind;
      if (correction.number !== undefined) row.number = correction.number;
      if (correction.included !== undefined) row.included = correction.included ? 1 : 0;
    }
    if (![...chapters.values()].some((row) => row.included === 1)) {
      throw new ApiError('bad_request', 'At least one chapter is needed.');
    }
    const read = [...new Set(input.readChapterIds)].map(own).sort((a, b) => a.ord - b.ord);
    if (read.some((row) => row.included === 0)) {
      throw new ApiError('bad_request', 'Only chapters of the story can be marked as read.');
    }

    const next = nextRev(db, ownerId);
    const seriesId = chooseSeries(db, ownerId, input.series, next);
    db.prepare(
      `UPDATE books SET state = 'active', title = ?, author = ?, series_id = ?, series_number = ?, rev = ?
       WHERE id = ? AND owner_id = ?`,
    ).run(
      input.title,
      input.author || null,
      seriesId,
      input.series.kind === 'none' ? null : input.series.number,
      next,
      bookId,
      ownerId,
    );
    const update = db.prepare(
      'UPDATE chapters SET kind = ?, number = ?, included = ?, rev = ? WHERE id = ? AND owner_id = ?',
    );
    for (const row of chapters.values()) {
      update.run(row.kind, row.number, row.included, next, row.id, ownerId);
    }

    const at = now();
    const tick = db.prepare('INSERT INTO reads (owner_id, chapter_id, at) VALUES (?, ?, ?)');
    for (const row of read) tick.run(ownerId, row.id, at);
    if (read.length > 0) {
      touchChapterDependents(
        db,
        ownerId,
        read.map((row) => row.id),
        next,
      );
    }
    const queued = db.prepare(
      "UPDATE chapters SET recap_state = 'queued', recap_job_id = ? WHERE id = ? AND owner_id = ?",
    );
    for (const row of read) {
      const job = jobs.enqueue(ownerId, {
        kind: 'recap',
        bookId,
        chapterId: row.id,
        ord: row.ord,
        dedupeKey: `recap:${row.id}`,
      });
      queued.run(job.id, row.id, ownerId);
    }
    jobs.enqueue(ownerId, { kind: 'book_images', bookId, dedupeKey: `book_images:${bookId}` });
    return next;
  });
  events.publish(ownerId, { type: 'sync', rev });
  linkPositions(services, ownerId, bookId);
  jobs.wake();
};

/** Removes a draft for good. Nothing of the reader hangs on it yet. Its files go with the next clean up. */
export const discardDraft = (services: Services, ownerId: Id, bookId: Id): void => {
  const { db } = services;
  transact(db, () => {
    findDraft(db, ownerId, bookId);
    // Explicit, so that the search index is emptied too.
    db.prepare('DELETE FROM passages WHERE book_id = ? AND owner_id = ?').run(bookId, ownerId);
    db.prepare('DELETE FROM books WHERE id = ? AND owner_id = ?').run(bookId, ownerId);
  });
};

/**
 * Takes a confirmed book out of the library. Without its ticks nothing made from it can be seen, also not on
 * cards that other books of the series share. The rows stay stored, so a mistake can be repaired by hand.
 * The same file can be added again and then starts as a new book.
 */
export const removeBook = (services: Services, ownerId: Id, bookId: Id): void => {
  const { db, jobs, events } = services;
  const rev = transact(db, () => {
    const book = db
      .prepare(
        "SELECT 1 FROM books WHERE id = ? AND owner_id = ? AND state = 'active' AND deleted_at IS NULL",
      )
      .get(bookId, ownerId);
    if (!book) throw new ApiError('not_found');
    const open = db
      .prepare<[Id, Id], string>(
        `SELECT dedupe_key FROM jobs WHERE book_id = ? AND owner_id = ?
         AND state IN ('queued', 'running', 'failed')`,
      )
      .pluck()
      .all(bookId, ownerId);
    const chapters = db
      .prepare<[Id, Id], Id>('SELECT id FROM chapters WHERE book_id = ? AND owner_id = ?')
      .pluck()
      .all(bookId, ownerId);
    jobs.cancel(ownerId, open);
    untickChapters(services, ownerId, chapters);
    db.prepare(
      'UPDATE kosync_progress SET book_id = NULL, chapter_id = NULL WHERE book_id = ? AND owner_id = ?',
    ).run(bookId, ownerId);
    const next = nextRev(db, ownerId);
    db.prepare('UPDATE books SET deleted_at = ?, rev = ? WHERE id = ? AND owner_id = ?').run(
      now(),
      next,
      bookId,
      ownerId,
    );
    return next;
  });
  events.publish(ownerId, { type: 'sync', rev });
  events.publish(ownerId, { type: 'status' });
};

export const listSeries = (services: Services, ownerId: Id): { id: Id; name: string; nextNumber: number }[] =>
  services.db
    .prepare<[Id], { id: Id; name: string; nextNumber: number }>(
      `SELECT s.id, s.name, coalesce(max(b.series_number), 0) + 1 AS nextNumber
       FROM series s
       LEFT JOIN books b ON b.series_id = s.id AND b.state = 'active' AND b.deleted_at IS NULL
       WHERE s.owner_id = ? AND s.deleted_at IS NULL
       GROUP BY s.id ORDER BY s.name COLLATE NOCASE`,
    )
    .all(ownerId);

export const revealTitle = (
  services: Services,
  ownerId: Id,
  chapterId: Id,
): { chapterId: Id; title: string | null; partTitle: string | null } => {
  const { db, events } = services;
  const { rev, chapter } = transact(db, () => {
    const chapter = db
      .prepare<[Id, Id], ChapterRow>(
        `SELECT ${CHAPTER_COLUMNS} FROM chapters WHERE id = ? AND owner_id = ?
         AND book_id IN (SELECT id FROM books WHERE deleted_at IS NULL)`,
      )
      .get(chapterId, ownerId);
    if (!chapter) throw new ApiError('not_found');
    const rev = nextRev(db, ownerId);
    db.prepare('UPDATE chapters SET title_revealed = 1, rev = ? WHERE id = ? AND owner_id = ?').run(
      rev,
      chapterId,
      ownerId,
    );
    // The name of the part now shows in all of its chapters.
    db.prepare('UPDATE chapters SET rev = ? WHERE book_id = ? AND part_ord = ? AND owner_id = ?').run(
      rev,
      chapter.book_id,
      chapter.part_ord,
      ownerId,
    );
    return { rev, chapter };
  });
  events.publish(ownerId, { type: 'sync', rev });
  return { chapterId, title: chapter.title, partTitle: chapter.part_title };
};

const fileNameOf = (header: string | undefined): string => {
  if (!header) throw new ApiError('bad_request', 'The header x-file-name is missing.');
  try {
    return decodeURIComponent(header);
  } catch {
    throw new ApiError('bad_request', 'The header x-file-name is not URI encoded.');
  }
};

export const bookRoutes = (app: App, services: Services): void => {
  route(app, api.uploadBook, async ({ c, ownerId }) => {
    const fileName = fileNameOf(c.req.header('x-file-name'));
    const tempPath = services.files.tempPath();
    await receiveUpload(c.req.raw, tempPath);
    return importBook(services, ownerId, { tempPath, fileName });
  });
  route(app, api.bookDraft, ({ ownerId, params, query }) =>
    getDraft(services, ownerId, params.id, new Set(query.read?.split(',').map(Number))),
  );
  route(app, api.confirmBook, ({ ownerId, params, body }) => {
    confirmBook(services, ownerId, params.id, body);
    return { bookId: params.id };
  });
  route(app, api.discardDraft, ({ ownerId, params }) => {
    discardDraft(services, ownerId, params.id);
    return { ok: true as const };
  });
  route(app, api.removeBook, ({ ownerId, params }) => {
    removeBook(services, ownerId, params.id);
    return { ok: true as const };
  });
  route(app, api.listSeries, ({ ownerId }) => ({ series: listSeries(services, ownerId) }));
  route(app, api.revealTitle, ({ ownerId, params }) => revealTitle(services, ownerId, params.id));
};
