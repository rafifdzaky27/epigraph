import { type Card, type Id, type PictureBlock, type RecapBody, sureNames } from '@epigraph/shared';
import { holdsName } from '../db/holds-name';
import { type Db, nextRev, transact } from '../db/index';
import { visibleRow } from '../db/visible';
import { asOfBook, asOfChapter } from '../pipeline/context';
import { captionFrom } from '../pipeline/text';
import type { PictureWish } from '../pipeline/wishes';
import { USABLE_FIT } from './check';
import { distance } from './prepare';
import { SAME_PICTURE } from './search';

/** With fewer pictures than this, a recap gets a drawing of a moment that nobody has painted. */
/** At least so many other recaps stand between two that show the same picture. In most books it comes only once. */
const RECAPS_BETWEEN = 100;

/**
 * The fullest name of a card that stands in a text. The caption of its pictures: the card can have a name
 * today that the reader did not know in that chapter, and a mark can stand on other words.
 */
export const nameIn = (card: Card, text: string): string | null =>
  sureNames(card)
    .filter((name) => holdsName(text, name))
    .sort((a, b) => b.length - a.length)[0] ?? null;

/** The main points of a recap as one text. */
export const pointsOf = (body: RecapBody): string =>
  body.blocks.map((block) => (block.type === 'text' ? block.body.text : '')).join('\n');

interface Recap {
  id: Id;
  chapterId: Id;
  /** Its place among the recaps of the book. */
  place: number;
  body: RecapBody;
  /** Pictures that the reader changed (the new one) or removed (null), by block. */
  edits: Map<Id, Id | null>;
  /** Pictures that were searched for the words of the recap, by block. Their caption is right. */
  found: Map<Id, Id>;
  changed: boolean;
}

/** The recaps of a book in reading order, and which picture stands where. */
export const recapsOf = (db: Db, ownerId: Id, bookId: Id) => {
  const editsOf = db.prepare<[Id], { blockId: Id; removed: number; imageId: Id | null }>(
    'SELECT block_id AS blockId, removed, image_id AS imageId FROM recap_edits WHERE recap_id = ?',
  );
  const recaps = db
    .prepare<[Id, Id], { id: Id; chapterId: Id; body: string; wishes: string }>(
      `SELECT x.id, x.chapter_id AS chapterId, x.body, x.wishes FROM recaps x
       JOIN chapters ch ON ch.id = x.chapter_id WHERE x.owner_id = ? AND x.book_id = ? ORDER BY ch.ord`,
    )
    .all(ownerId, bookId)
    .map(({ id, chapterId, body, wishes }, place): Recap => {
      const found = (JSON.parse(wishes ?? '[]') as PictureWish[]).flatMap((wish): [Id, Id][] =>
        wish.found ? [[wish.blockId, wish.found]] : [],
      );
      return {
        id,
        chapterId,
        place,
        body: JSON.parse(body) as RecapBody,
        edits: new Map(
          editsOf.all(id).flatMap(({ blockId, removed, imageId }): [Id, Id | null][] => {
            if (removed === 1) return [[blockId, null]];
            return imageId ? [[blockId, imageId]] : [];
          }),
        ),
        found: new Map(found),
        changed: false,
      };
    });

  const cards = new Map<Id, Card | null>();
  const cardOf = (id: Id): Card | null => {
    const known = cards.get(id);
    if (known !== undefined) return known;
    const card = visibleRow(db, ownerId, 'card', id)?.data ?? null;
    cards.set(id, card);
    return card;
  };

  const phashes = new Map(
    db
      .prepare<[Id], [Id, string]>('SELECT id, phash FROM images WHERE owner_id = ? AND phash IS NOT NULL')
      .raw()
      .all(ownerId),
  );
  const isSame = (a: Id, b: Id): boolean => {
    const [one, other] = [phashes.get(a), phashes.get(b)];
    return a === b || Boolean(one && other && distance(one, other) <= SAME_PICTURE);
  };

  const fitOf = db
    .prepare<[Id, Id], number | null>('SELECT fit FROM card_images WHERE card_id = ? AND image_id = ?')
    .pluck();
  const good = new Map<Id, Id[]>();
  /** Clear pictures of a card. A drawing and a picture that the reader added have no fit. */
  const picturesOf = (card: Card): Id[] => {
    const known = good.get(card.id);
    if (known) return known;
    const all = [...new Set([card.heroImageId, ...card.images.map((item) => item.imageId)])];
    const pictures = all.flatMap((id) => {
      if (!id || (fitOf.get(card.id, id) ?? USABLE_FIT) < USABLE_FIT) return [];
      return visibleRow(db, ownerId, 'image', id)?.data.blurOnly === false ? [id] : [];
    });
    good.set(card.id, pictures);
    return pictures;
  };

  const isBookPicture = db.prepare<[Id], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'book'").pluck();

  const shownBy = (recap: Recap, block: PictureBlock): Id | null => {
    const edit = recap.edits.get(block.id);
    return edit === undefined ? block.imageId : edit;
  };
  /** The recaps that show a picture. `isFixed` is true where it stays in any case. */
  const placesOf = (imageId: Id, except?: Id): { place: number; isFixed: boolean }[] =>
    recaps.flatMap((recap) =>
      recap.body.blocks.flatMap((block) => {
        if (block.type !== 'picture' || block.id === except) return [];
        const shown = shownBy(recap, block);
        return shown && isSame(shown, imageId)
          ? [{ place: recap.place, isFixed: !isPortrait(recap, block) }]
          : [];
      }),
    );
  const isFar = (recap: Recap, { place }: { place: number }) =>
    Math.abs(place - recap.place) > RECAPS_BETWEEN;

  /** A picture that stands for a card and may be exchanged for another one of it. */
  const isPortrait = (recap: Recap, block: PictureBlock): boolean => {
    if (block.cardId === null || recap.edits.has(block.id)) return false;
    // It was searched for this very moment, and nobody claims that it is a picture of the card.
    if (recap.body.version && recap.found.get(block.id) === block.imageId) return false;
    const card = cardOf(block.cardId);
    const isOfCard = card !== null && picturesOf(card).includes(block.imageId);
    if (isBookPicture.get(block.imageId)) return isOfCard;
    return !(isOfCard && recap.found.get(block.id) === block.imageId);
  };

  /** The picture of a card that recaps show least, unless each one stands too near already. */
  const pick = (card: Card, recap: Recap, except?: Id): { imageId: Id; times: number } | null =>
    picturesOf(card)
      .map((imageId) => ({ imageId, places: placesOf(imageId, except) }))
      .filter(({ places }) => places.every((place) => isFar(recap, place)))
      .map(({ imageId, places }) => ({ imageId, times: places.length }))
      .sort((a, b) => a.times - b.times)[0] ?? null;

  /** Runs `work` with the cards and pictures that the reader knew in the chapter of this recap, or in its book. */
  const inTimeOfRecap = <T>({ chapterId }: Recap, work: () => T, { ofBook = false } = {}): T => {
    cards.clear();
    good.clear();
    try {
      return ofBook ? asOfBook(db, ownerId, bookId, work) : asOfChapter(db, ownerId, chapterId, work);
    } finally {
      cards.clear();
      good.clear();
    }
  };

  return { recaps, inTimeOfRecap, cardOf, picturesOf, shownBy, placesOf, isFar, isPortrait, pick };
};

type Recaps = ReturnType<typeof recapsOf>;

const isStored = (db: Db, imageId: Id): boolean =>
  db.prepare('SELECT 1 FROM images WHERE id = ? AND deleted_at IS NULL').get(imageId) !== undefined;

/** Takes out or exchanges what is not a picture of the card any more, or was shown a short time before. */
const correct = (db: Db, ownerId: Id, all: Recaps, recap: Recap): void => {
  const text = pointsOf(recap.body);
  const blocks = recap.body.blocks.flatMap((block) => {
    if (block.type !== 'picture' || !block.cardId || !all.isPortrait(recap, block)) return [block];
    const card = all.cardOf(block.cardId);
    // A picture that is hidden now comes back with the tick of its chapter.
    const isHidden = isStored(db, block.imageId) && !visibleRow(db, ownerId, 'image', block.imageId);
    if (!card || isHidden) return [block];
    // The first recaps showed faces with a name below. The later ones say what is to be seen.
    const caption = recap.body.version ? block.caption : nameIn(card, text);
    if (!caption) return [];
    const before = all
      .placesOf(block.imageId, block.id)
      .filter(({ place, isFixed }) => isFixed || place <= recap.place);
    const other = all.pick(card, recap, block.id);
    const stays =
      all.picturesOf(card).includes(block.imageId) &&
      before.every((place) => all.isFar(recap, place)) &&
      !(before.length > 0 && other?.times === 0);
    if (stays) return [{ ...block, caption }];
    if (!other) return [];
    // A caption tells what is to be seen, so it goes with its picture.
    const seen = recap.body.version && visibleRow(db, ownerId, 'image', other.imageId)?.data.description;
    return [{ ...block, caption: captionFrom(seen || caption), imageId: other.imageId }];
  });
  if (JSON.stringify(blocks) === JSON.stringify(recap.body.blocks)) return;
  recap.body = { ...recap.body, blocks };
  recap.changed = true;
};

/**
 * Keeps the pictures of cards in the recaps right, without AI: exchanges repeated ones and takes out those that
 * do not belong to the card any more. It never adds one, because a face beside a text explains nothing. What the
 * reader changed stays. A second run changes nothing. Returns the new rev.
 */
export const spreadPictures = (db: Db, ownerId: Id): number | null =>
  transact(db, () => {
    const books = db
      .prepare<[Id], Id>('SELECT DISTINCT book_id FROM recaps WHERE owner_id = ?')
      .pluck()
      .all(ownerId);
    const changed = books.flatMap((bookId) => {
      const all = recapsOf(db, ownerId, bookId);
      for (const recap of all.recaps) {
        const shown = recap.body.blocks.flatMap((block) =>
          block.type === 'picture' && block.cardId ? [{ id: block.imageId, cardId: block.cardId }] : [],
        );
        if (shown.length === 0) continue;
        const isKnown = ({ id, cardId }: { id: Id; cardId: Id }) =>
          visibleRow(db, ownerId, 'image', id) !== null && all.cardOf(cardId) !== null;
        const ofBook = !all.inTimeOfRecap(recap, () => shown.every(isKnown));
        // Another picture of a card may show it as a later chapter does. One that does so already may be exchanged
        // for any other of this book.
        all.inTimeOfRecap(recap, () => correct(db, ownerId, all, recap), { ofBook });
      }
      return all.recaps.filter((recap) => recap.changed);
    });
    if (changed.length === 0) return null;
    const rev = nextRev(db, ownerId);
    const save = db.prepare('UPDATE recaps SET body = ?, rev = ? WHERE id = ?');
    for (const { id, body } of changed) save.run(JSON.stringify(body), rev, id);
    return rev;
  });
