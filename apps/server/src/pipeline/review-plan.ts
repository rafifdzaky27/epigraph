import type { Id } from '@epigraph/shared';
import type { Services } from '../services';

/** Fewer recaps than this have little to connect. */
const FIRST_AFTER = 3;
/** Each recap keeps its own cards up to date, so the whole book is looked at only now and then. */
const NEXT_AFTER = 8;
/** After every new recap of the book, and before old ones are written again. */
const LAST = 800_000;
/** A higher number gives every book one more look, because the rules for it have changed. */
const VERSION = 2;

export const reviewKey = (bookId: Id): string => `review-${VERSION}:${bookId}`;

/** Queues a look at all cards of the book when enough recaps are new since the last one. */
export const planReview = ({ db, jobs }: Pick<Services, 'db' | 'jobs'>, ownerId: Id, bookId: Id): void => {
  const dedupeKey = reviewKey(bookId);
  const last = db
    .prepare<[Id, string], string | null>(
      "SELECT max(coalesce(started_at, created_at)) FROM jobs WHERE owner_id = ? AND dedupe_key = ? AND state IN ('done', 'failed')",
    )
    .pluck()
    .get(ownerId, dedupeKey);
  const fresh = db
    .prepare<[Id, Id, string], number>(
      `SELECT count(*) FROM recaps x JOIN reads r ON r.owner_id = x.owner_id AND r.chapter_id = x.chapter_id
       WHERE x.owner_id = ? AND x.book_id = ? AND x.held = 0 AND x.created_at > ?`,
    )
    .pluck()
    .get(ownerId, bookId, last ?? '');
  if ((fresh ?? 0) < (last ? NEXT_AFTER : FIRST_AFTER)) return;
  jobs.enqueue(ownerId, { kind: 'recap', bookId, ord: LAST, dedupeKey });
};

/** Books whose recaps are older than this step get their first look. Call it once at the start. */
export const resumeReviews = (services: Pick<Services, 'db' | 'jobs'>): void => {
  const books = services.db
    .prepare<[], { id: Id; ownerId: Id }>(
      "SELECT id, owner_id AS ownerId FROM books WHERE state = 'active' AND deleted_at IS NULL",
    )
    .all();
  for (const { id, ownerId } of books) planReview(services, ownerId, id);
};
