import { chapterLabel, type Id, newId, now, type StoryBody } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { type PromptContext, setDeps } from '../db/visible';
import { visibleSql } from '../db/visible-sql';
import type { Services } from '../services';
import { contextAsOf } from './context';
import { lastTicked, readScope } from './evidence';

/** A shorter read is told by the recaps themselves. */
const MIN_RECAPS = 4;
/** Before all recaps: the reader wants it before they begin the next book. */
const FIRST = -1;
const LAST_RECAPS = 3;
const MAX_PEOPLE = 6;

const later = (more = '') => `EXISTS (
  SELECT 1 FROM books l WHERE l.owner_id = b.owner_id AND l.series_id = b.series_id
    AND l.series_place > b.series_place AND l.state = 'active' AND l.deleted_at IS NULL ${more})`;

/** Books that have a later one in their series. Nobody needs a page about the others yet. */
const EARLIER_BOOKS = `SELECT b.id,
    NOT EXISTS (SELECT 1 FROM chapters c WHERE c.book_id = b.id AND c.included = 1
      AND NOT EXISTS (SELECT 1 FROM reads r WHERE r.chapter_id = c.id AND r.owner_id = b.owner_id)) AS isFinished,
    EXISTS (SELECT 1 FROM chapters c JOIN reads r ON r.chapter_id = c.id AND r.owner_id = b.owner_id
      WHERE c.book_id = b.id AND c.included = 1 AND c.recap_state IN ('queued', 'running')) AS isPending,
    ${later(`AND EXISTS (SELECT 1 FROM chapters c JOIN reads r ON r.chapter_id = c.id AND r.owner_id = b.owner_id
      WHERE c.book_id = l.id)`)} AS isNextBegun
  FROM books b WHERE b.owner_id = ? AND b.state = 'active' AND b.deleted_at IS NULL AND ${later()}
  ORDER BY b.series_place`;

export interface EarlierBook {
  id: Id;
  /** Its ticked chapters that have a recap. */
  told: Id[];
  hasStory: boolean;
  /** The AI has something to write that no stored page tells. */
  needsAi: boolean;
}

/** What the page of each earlier book looks like for the chapters that are ticked now. */
export const earlierBooks = (db: Db, ownerId: Id): EarlierBook[] => {
  const books = db
    .prepare<[Id], { id: Id; isFinished: 0 | 1; isPending: 0 | 1; isNextBegun: 0 | 1 }>(EARLIER_BOOKS)
    .all(ownerId);
  return books.map(({ id, isFinished, isPending, isNextBegun }) => {
    const told = db
      .prepare<[{ ownerId: Id; id: Id }], Id>(
        `SELECT x.chapter_id FROM recaps x JOIN chapters ch ON ch.id = x.chapter_id AND ch.included = 1
         JOIN reads r ON r.chapter_id = ch.id AND r.owner_id = :ownerId
         WHERE x.owner_id = :ownerId AND x.book_id = :id AND x.held = 0 AND ${visibleSql('recap', 'x.id')}
         ORDER BY ch.ord`,
      )
      .pluck()
      .all({ ownerId, id });
    /** How many of these chapters the best page does not know. */
    const missing = db
      .prepare<[{ ownerId: Id; id: Id; told: string }], number>(
        `SELECT (SELECT count(*) FROM json_each(:told) t WHERE NOT EXISTS (
           SELECT 1 FROM deps d WHERE d.entity = 'book_story' AND d.entity_id = s.id AND d.chapter_id = t.value
         )) AS missing
         FROM book_stories s WHERE s.owner_id = :ownerId AND s.book_id = :id AND s.written_by = 'ai'
           AND ${visibleSql('book_story', 's.id')} ORDER BY missing LIMIT 1`,
      )
      .pluck()
      .get({ ownerId, id, told: JSON.stringify(told) });
    const hasStory = missing !== undefined;
    const wasWritten = db
      .prepare("SELECT 1 FROM book_stories WHERE book_id = ? AND written_by = 'ai'")
      .get(id);
    // While somebody still reads the earlier book, or reads it again, one page is enough: every new tick would write
    // another one.
    const isWanted = isFinished ? missing !== 0 : isNextBegun === 1 && !wasWritten;
    return { id, told, hasStory, needsAi: isWanted && !isPending && told.length >= MIN_RECAPS };
  });
};

export interface StoryMaterial {
  /** The recaps of the book in reading order, each with its label. */
  recaps: { label: string; recap: PromptContext['recaps'][number] }[];
  /** Characters by the number of chapters they are in, the most important first. */
  people: PromptContext['cards'];
  /** The last chapter that was read, for example "Chapter 46". */
  upTo: string;
  /** True when a chapter before it is not ticked. */
  skipped: boolean;
}

/** What the reader knew at the end of this book, without what later books told about its people. */
export const storyMaterial = (db: Db, ownerId: Id, bookId: Id): StoryMaterial | null => {
  const last = lastTicked(db, ownerId, bookId);
  const scope = last && readScope(db, ownerId, last);
  if (!scope) return null;
  const context = contextAsOf(db, scope);
  const chapters = new Map(
    db
      .prepare<[Id], Parameters<typeof chapterLabel>[0] & { id: Id }>(
        'SELECT id, ord, kind, number FROM chapters WHERE book_id = ?',
      )
      .all(bookId)
      .map((chapter) => [chapter.id, chapterLabel(chapter)]),
  );
  const recaps = context.recaps
    .filter((recap) => recap.bookId === bookId && recap.body)
    .map((recap) => ({ label: chapters.get(recap.chapterId) ?? '', recap }));
  const seen = new Map<Id, number>();
  for (const { recap } of recaps) {
    for (const id of recap.body?.cardIds ?? []) seen.set(id, (seen.get(id) ?? 0) + 1);
  }
  const people = context.cards
    .filter((card) => card.kind === 'character' && card.summary !== '' && seen.has(card.id))
    .sort((a, b) => (seen.get(b.id) ?? 0) - (seen.get(a.id) ?? 0));
  return { recaps, people, upTo: chapters.get(scope.chapterId) ?? '', skipped: scope.skipped };
};

/** Every chapter that these recaps and cards rest on. */
export const depsOf = (recaps: StoryMaterial['recaps'], people: StoryMaterial['people']): Id[] => [
  ...new Set([
    ...recaps.flatMap(({ recap }) => [recap.chapterId, ...recap.deps]),
    ...people.flatMap(({ textDeps }) => [...textDeps.name, ...textDeps.aliases, ...textDeps.summary]),
  ]),
];

/** The last recaps as they are, and what the cards say about the leading people. Costs no AI work. */
const writeFromRecaps = (db: Db, ownerId: Id, bookId: Id): boolean => {
  const material = storyMaterial(db, ownerId, bookId);
  const recaps = material?.recaps.slice(-LAST_RECAPS) ?? [];
  if (!material || recaps.length === 0) return false;
  const people = material.people.slice(0, MAX_PEOPLE);
  const body = JSON.stringify({
    upTo: material.upTo,
    parts: recaps.map(({ label, recap }) => ({ title: label, text: recap.body?.summary ?? '' })),
    people: people.map((card) => ({ cardId: card.id, text: card.summary })),
  } satisfies StoryBody);
  const deps = depsOf(recaps, people).sort();
  const stored = db
    .prepare<[Id], { id: Id; body: string }>(
      "SELECT id, body FROM book_stories WHERE book_id = ? AND written_by = 'recaps'",
    )
    .all(bookId);
  const [before] = stored;
  if (before?.body === body && stored.length === 1) {
    const known = db
      .prepare<[Id], Id>("SELECT chapter_id FROM deps WHERE entity = 'book_story' AND entity_id = ?")
      .pluck()
      .all(before.id);
    if (known.sort().join() === deps.join()) return false;
  }
  storeStory(db, {
    ownerId,
    bookId,
    writtenBy: 'recaps',
    body,
    deps,
    replaces: stored.map(({ id }) => id),
  });
  return true;
};

/** Stores a page. The caller gives the book a new `rev`. */
export const storeStory = (
  db: Db,
  story: {
    ownerId: Id;
    bookId: Id;
    writtenBy: 'ai' | 'recaps';
    body: string;
    deps: Id[];
    replaces: Id[];
  },
): void => {
  for (const id of story.replaces) {
    setDeps(db, 'book_story', id, []);
    db.prepare('DELETE FROM book_stories WHERE id = ?').run(id);
  }
  const id = newId();
  db.prepare(
    'INSERT INTO book_stories (id, owner_id, book_id, written_by, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, story.ownerId, story.bookId, story.writtenBy, story.body, now());
  setDeps(db, 'book_story', id, story.deps);
};

export const touchBook = (db: Db, ownerId: Id, bookId: Id): number => {
  const rev = nextRev(db, ownerId);
  db.prepare('UPDATE books SET rev = ? WHERE id = ?').run(rev, bookId);
  return rev;
};

/**
 * Keeps "The story so far" of every earlier book ready. Call it when ticks, recaps, books or their order change, in
 * the same transaction. A page from the recaps is there at once, and the AI replaces it when that is worth it.
 */
export const planStories = ({ db, jobs }: Pick<Services, 'db' | 'jobs'>, ownerId: Id): void =>
  transact(db, () => {
    for (const book of earlierBooks(db, ownerId)) {
      if (!book.hasStory && writeFromRecaps(db, ownerId, book.id)) touchBook(db, ownerId, book.id);
      if (!book.needsAi) continue;
      // The number lets one that failed start again only when there is more to tell.
      const dedupeKey = `story:${book.id}:${book.told.length}`;
      const hasFailed = db
        .prepare<[Id, string]>(
          "SELECT 1 FROM jobs WHERE owner_id = ? AND dedupe_key = ? AND state = 'failed'",
        )
        .get(ownerId, dedupeKey);
      if (hasFailed) continue;
      jobs.enqueue(ownerId, { kind: 'recap', bookId: book.id, targetId: book.id, ord: FIRST, dedupeKey });
    }
  });

/** Books that were there before this step existed. Call it once at the start. */
export const resumeStories = (services: Pick<Services, 'db' | 'jobs'>): void => {
  for (const id of services.db.prepare<[], Id>('SELECT id FROM users').pluck().all())
    planStories(services, id);
};
