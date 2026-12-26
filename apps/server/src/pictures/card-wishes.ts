import type { Id } from '@epigraph/shared';
import type { Db } from '../db/index';
import { visibleRow } from '../db/visible';
import type { Painter } from './painter';
import { wantsSearch } from './search-memory';

/** Raise it after a change that lets drawings of cards succeed that were refused before. They get one more try. */
const CARD_DRAWING_VERSION = 1;

/** Remembers that no drawing of a card was good enough, so that it is not tried again and again. */
export const rememberUndrawn = (db: Db, cardId: Id): void => {
  db.prepare('UPDATE picture_rounds SET undrawn = ? WHERE card_id = ?').run(CARD_DRAWING_VERSION, cardId);
};

/** Words for ideas have nothing to show. A storm or a piece of clothing has: then a fact says how it looks. */
const CAN_BE_DRAWN = 'EXISTS (SELECT 1 FROM card_facts f WHERE f.card_id = c.id AND f.visual = 1)';

/** True for a card without a picture that was searched, and whose drawings only earlier rules refused. */
export const mayBeDrawnNow = (db: Db, cardId: Id): boolean =>
  db
    .prepare(
      `SELECT 1 FROM cards c JOIN picture_rounds p ON p.card_id = c.id
       WHERE c.id = ? AND (c.kind <> 'term' OR ${CAN_BE_DRAWN}) AND c.deleted_at IS NULL AND c.hero_image_id IS NULL
         AND c.user_hero_image_id IS NULL AND c.user_hero_removed = 0 AND coalesce(p.undrawn, 0) < ?`,
    )
    .get(cardId, CARD_DRAWING_VERSION) !== undefined;

/** The jobs of a card are found again by this key. */
export const cardJobKey = (cardId: Id): string => `card_picture:${cardId}`;

/** Pictures of the newest recap come first, after the characters who come back and before all other cards. */
export const recapPicturesOrd = (chapterOrd: number): number => -(1000 + chapterOrd);

/** A character with this many facts comes back again and again, and the drawings of recaps need a face for them. */
const RECURRING_FACTS = 4;

/** Puts the waiting jobs of cards in order: characters first, and those with the most facts before the others. */
export const mainCardsFirst = (db: Db): void => {
  db.prepare(
    `UPDATE jobs SET ord = -(SELECT CASE WHEN c.kind <> 'character' THEN 0 WHEN count(f.id) >= ${RECURRING_FACTS} THEN 10000 ELSE 100 END
       + count(f.id) FROM cards c
       LEFT JOIN card_facts f ON f.card_id = c.id WHERE c.id = jobs.target_id)
     WHERE kind = 'recap_pictures' AND state = 'queued' AND target_id IN (SELECT id FROM cards)`,
  ).run();
};

/** True for a picture that the app drew itself. */
const isDrawn = (db: Db, imageId: Id | null): boolean =>
  db.prepare("SELECT 1 FROM images WHERE id = ? AND origin = 'ai'").get(imageId) !== undefined;

/** True when a service drew the picture of a card that is poorer than the present one, and the reader chose none. */
export const hasPoorDrawing = (db: Db, cardId: Id, painter: Painter | null): boolean =>
  painter?.drawsFromPortraits === true &&
  db
    .prepare(
      `SELECT 1 FROM cards c JOIN images i ON i.id = c.hero_image_id
       WHERE c.id = ? AND c.user_hero_image_id IS NULL AND c.user_hero_removed = 0
         AND i.origin = 'ai' AND i.drawn_by IS NOT ?`,
    )
    .get(cardId, painter.name) !== undefined;

/**
 * Cards of a recap that need a picture: without any, or with a drawing for which fan art may be found now.
 */
export const cardsWithoutPicture = (db: Db, ownerId: Id, cardIds: readonly Id[]): Id[] => {
  const chosen = db
    .prepare<[Id], number>(
      'SELECT user_hero_removed = 1 OR user_hero_image_id IS NOT NULL FROM cards WHERE id = ?',
    )
    .pluck();
  const looks = db.prepare<[Id], number>(`SELECT 1 FROM cards c WHERE c.id = ? AND ${CAN_BE_DRAWN}`).pluck();
  return cardIds.filter((id) => {
    const card = visibleRow(db, ownerId, 'card', id)?.data;
    if (!card || (card.kind === 'term' && !looks.get(id)) || chosen.get(id) === 1) return false;
    return (!card.heroImageId || isDrawn(db, card.heroImageId)) && wantsSearch(db, card);
  });
};
