import type { Id } from '@epigraph/shared';
import type { Db } from '../db/index';
import { visibleRow } from '../db/visible';
import { wantsSearch } from './search-memory';
import { MAIN_FACTS } from './subject';

/** The jobs of a card are found again by this key. */
export const cardJobKey = (cardId: Id): string => `card_picture:${cardId}`;

/** Pictures of the newest recap come first, after the main characters and before all other cards. */
export const recapPicturesOrd = (chapterOrd: number): number => -(1000 + chapterOrd);

/** Puts the waiting jobs of cards in order: characters first, and those with the most facts before the others. */
export const mainCardsFirst = (db: Db): void => {
  db.prepare(
    `UPDATE jobs SET ord = -(SELECT CASE WHEN c.kind <> 'character' THEN 0 WHEN count(f.id) >= ${MAIN_FACTS} THEN 10000 ELSE 100 END
       + count(f.id) FROM cards c
       LEFT JOIN card_facts f ON f.card_id = c.id WHERE c.id = jobs.target_id)
     WHERE kind = 'recap_pictures' AND state = 'queued' AND target_id IN (SELECT id FROM cards)`,
  ).run();
};

/** True for a picture that the app drew itself. */
const isDrawn = (db: Db, imageId: Id | null): boolean =>
  db.prepare("SELECT 1 FROM images WHERE id = ? AND origin = 'ai'").get(imageId) !== undefined;

/**
 * Cards of a recap that need a picture: without any, or with a drawing for which fan art may be found now. Words
 * for ideas have nothing to show.
 */
export const cardsWithoutPicture = (db: Db, ownerId: Id, cardIds: readonly Id[]): Id[] => {
  const chosen = db
    .prepare<[Id], number>(
      'SELECT user_hero_removed = 1 OR user_hero_image_id IS NOT NULL FROM cards WHERE id = ?',
    )
    .pluck();
  return cardIds.filter((id) => {
    const card = visibleRow(db, ownerId, 'card', id)?.data;
    if (!card || card.kind === 'term' || chosen.get(id) === 1) return false;
    return (!card.heroImageId || isDrawn(db, card.heroImageId)) && wantsSearch(db, card);
  });
};
