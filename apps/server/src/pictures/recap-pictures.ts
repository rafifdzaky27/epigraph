import {
  type Card,
  type CardKind,
  type Id,
  MAX_RECAP_VISUALS,
  newId,
  type PictureBlock,
  type PictureSubject,
  type RecapBody,
  sureNames,
} from '@epigraph/shared';
import { holdsName } from '../db/holds-name';
import { type Db, nextRev, transact } from '../db/index';
import { visibleRow } from '../db/visible';
import type { PictureWish } from '../pipeline/wishes';
import { USABLE_FIT } from './check';
import { distance } from './prepare';
import { SAME_PICTURE } from './search';

/** Pictures that a recap gets when enough can be found. */
export const ENOUGH = 2;
/** From this many facts on, the book says much about a card, and its picture matters most. */
export const MAIN_FACTS = 10;
/** At least so many other recaps stand between two that show the same picture. */
const RECAPS_BETWEEN = 6;

/** Kinds of cards that have something to show. */
export const SUBJECTS: Partial<Record<CardKind, PictureSubject>> = {
  character: 'character',
  creature: 'creature',
  place: 'place',
  object: 'object',
};

export const isMain = (card: Card): boolean =>
  (card.kind === 'character' || card.kind === 'creature') && card.facts.length >= MAIN_FACTS;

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
  /** Its place among the recaps of the book. */
  place: number;
  body: RecapBody;
  /** All its pictures are found, and the reader may see it. */
  isOpen: boolean;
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
    .prepare<[Id, Id], { id: Id; body: string; wishes: string; state: string }>(
      `SELECT x.id, x.body, x.wishes, x.pictures_state AS state FROM recaps x
       JOIN chapters ch ON ch.id = x.chapter_id WHERE x.owner_id = ? AND x.book_id = ? ORDER BY ch.ord`,
    )
    .all(ownerId, bookId)
    .map(({ id, body, wishes, state }, place): Recap => {
      const found = (JSON.parse(wishes ?? '[]') as PictureWish[]).flatMap((wish): [Id, Id][] =>
        wish.found ? [[wish.blockId, wish.found]] : [],
      );
      return {
        id,
        place,
        body: JSON.parse(body) as RecapBody,
        isOpen: state === 'done' && Boolean(visibleRow(db, ownerId, 'recap', id)?.data.body),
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

  return { recaps, cardOf, picturesOf, shownBy, placesOf, isFar, isPortrait, pick };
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
    const caption = nameIn(card, text);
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
    return other ? [{ ...block, caption, imageId: other.imageId }] : [];
  });
  if (JSON.stringify(blocks) === JSON.stringify(recap.body.blocks)) return;
  recap.body = { ...recap.body, blocks };
  recap.changed = true;
};

/** Adds the picture of one card that the points name. Those that recaps show least come first. */
const addPortrait = (all: Recaps, recap: Recap, wanted: (card: Card) => boolean): boolean => {
  const { blocks, cardIds } = recap.body;
  const marked = blocks.flatMap((block) =>
    block.type === 'text' ? block.body.marks.flatMap((m) => (m.target === 'card' ? m.targetId : [])) : [],
  );
  const there = new Set(blocks.map((block) => (block.type === 'picture' ? block.cardId : null)));
  const text = pointsOf(recap.body);
  const best = [...new Set([...marked, ...cardIds])]
    .flatMap((id) => {
      const card = there.has(id) ? null : all.cardOf(id);
      const caption = card && SUBJECTS[card.kind] && wanted(card) ? nameIn(card, text) : null;
      const at = blocks.findIndex(
        (block, index) =>
          card &&
          block.type === 'text' &&
          (blocks[index + 1]?.type ?? 'text') === 'text' &&
          nameIn(card, block.body.text) !== null,
      );
      const picture = card && caption && at >= 0 ? all.pick(card, recap) : null;
      return card && caption && picture ? [{ card, caption, at, ...picture }] : [];
    })
    .sort((a, b) => a.times - b.times || b.card.facts.length - a.card.facts.length)[0];
  if (!best) return false;
  const { card, caption, at, imageId } = best;
  const block: PictureBlock = { type: 'picture', id: newId(), imageId, caption, cardId: card.id };
  recap.body = { ...recap.body, blocks: blocks.toSpliced(at + 1, 0, block) };
  recap.changed = true;
  return true;
};

const addMain = (all: Recaps, recap: Recap): void => {
  const isMainId = (id: Id | null) => {
    const card = id && all.cardOf(id);
    return Boolean(card && isMain(card));
  };
  const { body, changed } = recap;
  if (body.blocks.some((block) => block.type === 'picture' && isMainId(block.cardId))) return;
  if (body.blocks.filter((block) => block.type !== 'text').length >= MAX_RECAP_VISUALS) {
    const lesser = body.blocks.findLast((block) => block.type === 'picture' && all.isPortrait(recap, block));
    if (!lesser) return;
    recap.body = { ...body, blocks: body.blocks.filter((block) => block !== lesser) };
  }
  if (!addPortrait(all, recap, isMain)) Object.assign(recap, { body, changed });
};

const addOthers = (all: Recaps, recap: Recap): void => {
  const count = (type: 'picture' | 'diagram') =>
    recap.body.blocks.filter((block) => block.type === type).length;
  while (count('picture') < ENOUGH && count('picture') + count('diagram') < MAX_RECAP_VISUALS) {
    if (!addPortrait(all, recap, () => true)) return;
  }
};

/**
 * Spreads the stored pictures of the cards over the recaps, without AI. Exchanges repeated ones, then gives
 * each recap a main character of its chapter, then fills up. What the reader changed stays, and a recap from
 * which the reader removed a picture gets no new ones. A second run changes nothing. Returns the new rev.
 */
export const spreadPictures = (db: Db, ownerId: Id): number | null =>
  transact(db, () => {
    const books = db
      .prepare<[Id], Id>('SELECT DISTINCT book_id FROM recaps WHERE owner_id = ?')
      .pluck()
      .all(ownerId);
    const changed = books.flatMap((bookId) => {
      const all = recapsOf(db, ownerId, bookId);
      for (const recap of all.recaps) correct(db, ownerId, all, recap);
      const open = all.recaps.filter(({ isOpen, edits }) => isOpen && ![...edits.values()].includes(null));
      for (const recap of open) addMain(all, recap);
      for (const recap of open) addOthers(all, recap);
      return all.recaps.filter((recap) => recap.changed);
    });
    if (changed.length === 0) return null;
    const rev = nextRev(db, ownerId);
    const save = db.prepare('UPDATE recaps SET body = ?, rev = ? WHERE id = ?');
    for (const { id, body } of changed) save.run(JSON.stringify(body), rev, id);
    return rev;
  });
