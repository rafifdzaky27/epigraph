import { type Chapter, furthestRead, type Id, inReadingOrder, nextToRead } from '@epigraph/shared';

export type Tickable = Pick<Chapter, 'id' | 'ord' | 'kind' | 'number' | 'read'>;

/** More chapters than this at once, or a longer jump ahead, are asked about first. */
const WITHOUT_ASKING = 3;

/** How many chapters past the furthest read one the last of `ids` is. Negative or 0 before it. */
export const jumpOf = (chapters: readonly Tickable[], ids: readonly Id[]): number => {
  const order = inReadingOrder(chapters).map((chapter) => chapter.id);
  const furthest = furthestRead(chapters);
  const last = Math.max(...ids.map((id) => order.indexOf(id)));
  return last - (furthest ? order.indexOf(furthest.id) : -1);
};

/** Ticking reveals content and starts AI work, so a large step is never made by one tap. */
export const isLargeTick = (chapters: readonly Tickable[], ids: readonly Id[]): boolean =>
  ids.length > WITHOUT_ASKING || jumpOf(chapters, ids) > WITHOUT_ASKING;

export const isNextOnly = (chapters: readonly Tickable[], ids: readonly Id[]): boolean =>
  ids.length === 1 && ids[0] === nextToRead(chapters)?.id;

/** The read chapters after `ord`. Without them the reader is back at that place. */
export const readAfter = <T extends Tickable>(chapters: readonly T[], ord: number): T[] =>
  inReadingOrder(chapters).filter((chapter) => chapter.read && chapter.ord > ord);
