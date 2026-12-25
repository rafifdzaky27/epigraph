import {
  type Card,
  type CardKind,
  type Id,
  newId,
  type PictureSubject,
  type RecapBody,
} from '@epigraph/shared';
import type { Db } from '../db/index';
import { visibleRow } from '../db/visible';
import type { PictureWish } from '../pipeline/wishes';

const SUBJECTS: Partial<Record<CardKind, PictureSubject>> = {
  character: 'character',
  creature: 'creature',
  place: 'place',
  object: 'object',
};

/** How often the recaps of an owner show each picture, by its id. */
export const timesShown = (db: Db, ownerId: Id): Map<Id, number> =>
  new Map(
    db
      .prepare<[Id], [Id, number]>(
        `SELECT json_extract(b.value, '$.imageId'), count(*)
         FROM recaps x, json_each(x.body, '$.blocks') b
         WHERE x.owner_id = ? AND json_extract(b.value, '$.type') = 'picture' GROUP BY 1`,
      )
      .raw()
      .all(ownerId),
  );

/** The jobs of a card are found again by this key. */
export const cardJobKey = (cardId: Id): string => `card_picture:${cardId}`;

/**
 * Puts the waiting jobs of cards in order: characters first, and those with the most facts before the others.
 * All of them come before the recaps, which can then show what was found.
 */
export const mainCardsFirst = (db: Db): void => {
  db.prepare(
    `UPDATE jobs SET ord = -(SELECT iif(c.kind = 'character', 1000, 0) + count(f.id) FROM cards c
       LEFT JOIN card_facts f ON f.card_id = c.id WHERE c.id = jobs.target_id)
     WHERE kind = 'recap_pictures' AND state = 'queued' AND target_id IN (SELECT id FROM cards)`,
  ).run();
};

/** Cards for which a search has ended already. */
const searchedCards = (db: Db, ownerId: Id): Set<Id> =>
  new Set(
    db
      .prepare<{ ownerId: Id }, Id>(
        `SELECT card_id FROM (
           SELECT json_extract(w.value, '$.cardId') AS card_id FROM recaps x, json_each(x.wishes) w
           WHERE x.owner_id = :ownerId AND x.pictures_state = 'done'
           UNION SELECT target_id FROM jobs
           WHERE owner_id = :ownerId AND state = 'done' AND dedupe_key = 'card_picture:' || target_id
         ) WHERE card_id IS NOT NULL`,
      )
      .pluck()
      .all({ ownerId }),
  );

/** Cards of a recap that still need their first picture. Words for ideas have nothing to show. */
export const cardsWithoutPicture = (db: Db, ownerId: Id, cardIds: readonly Id[]): Id[] => {
  const searched = db
    .prepare<[Id, string], 1>("SELECT 1 FROM jobs WHERE owner_id = ? AND state = 'done' AND dedupe_key = ?")
    .pluck();
  const removed = db.prepare<[Id], number>('SELECT user_hero_removed FROM cards WHERE id = ?').pluck();
  return cardIds.filter((id) => {
    const card = visibleRow(db, ownerId, 'card', id)?.data;
    if (!card || card.kind === 'term' || card.heroImageId || removed.get(id) === 1) return false;
    return !searched.get(ownerId, cardJobKey(id));
  });
};

const picturesOf = (card: Card): Id[] => [
  ...new Set([card.heroImageId, ...card.images.map((item) => item.imageId)].flatMap((id) => id ?? [])),
];

/**
 * Wishes for the cards that a recap names, at most one below each point. Cards that other recaps show least
 * come first, so that the pictures change from chapter to chapter. The caption is the phrase of the recap: the
 * card can have a name today that the reader did not know in that chapter.
 */
export const cardWishes = (
  db: Db,
  ownerId: Id,
  body: RecapBody,
  done: readonly PictureWish[],
): PictureWish[] => {
  const shown = timesShown(db, ownerId);
  const searched = searchedCards(db, ownerId);
  const isClear = (id: Id) => visibleRow(db, ownerId, 'image', id)?.data.blurOnly === false;
  const taken = new Set(done.flatMap((wish) => wish.cardId ?? []));
  return body.blocks
    .flatMap((block) => {
      if (block.type !== 'text' || done.some((wish) => wish.afterBlockId === block.id)) return [];
      const options = block.body.marks.flatMap((mark) => {
        if (mark.target !== 'card' || taken.has(mark.targetId)) return [];
        const card = visibleRow(db, ownerId, 'card', mark.targetId)?.data;
        const subject = card && SUBJECTS[card.kind];
        if (!subject) return [];
        // Searching once more finds the same.
        if (searched.has(card.id) && !picturesOf(card).some(isClear)) return [];
        const phrase = block.body.text.slice(mark.start, mark.end);
        return {
          used: Math.max(0, ...picturesOf(card).map((id) => shown.get(id) ?? 0)),
          wish: {
            blockId: newId(),
            afterBlockId: block.id,
            subject,
            cardId: card.id,
            caption: phrase.charAt(0).toUpperCase() + phrase.slice(1),
            search: card.name,
            deps: card.textDeps.name,
          },
        };
      });
      return options.sort((a, b) => a.used - b.used).slice(0, 1);
    })
    .sort((a, b) => a.used - b.used)
    .map(({ wish }) => wish);
};

/** The picture of a card that recaps have shown least. */
export const leastShown = (db: Db, ownerId: Id, card: Card, fits: (id: Id) => boolean): Id | null => {
  const shown = timesShown(db, ownerId);
  const times = (id: Id) => shown.get(id) ?? 0;
  return (
    picturesOf(card)
      .filter(fits)
      .sort((a, b) => times(a) - times(b))[0] ?? null
  );
};
