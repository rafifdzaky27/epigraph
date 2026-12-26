import { type Id, normalizeText } from '@epigraph/shared';
import type { Db } from '../db/index';
import { visibleIds, visibleRow } from '../db/visible';
import { nameIn } from './recap-pictures';
import type { Subject } from './subject';

/** More than these make every face less like its portrait. */
const MAX_PORTRAITS = 4;

/** The picture of somebody who is in a scene. */
export interface Portrait {
  name: string;
  imageId: Id;
  /** What the picture shows, in words. */
  description: string | null;
  /** Chapters behind the picture and the name. */
  deps: Id[];
}

/**
 * The people and creatures that the name of a scene mentions, with the pictures of their cards. Only what the
 * reader sees already. A drawing of an earlier service is left out, because nobody is meant to look like it.
 */
export const portraitsIn = (db: Db, ownerId: Id, subject: Subject, painter: string): Portrait[] => {
  const isOldDrawing = db
    .prepare<[Id, string], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'ai' AND drawn_by IS NOT ?")
    .pluck();
  const text = ` ${normalizeText(subject.name)} `;
  return (visibleIds(db, ownerId, subject.bookId).card ?? [])
    .flatMap((id) => {
      const card = visibleRow(db, ownerId, 'card', id)?.data;
      if (!card?.heroImageId || (card.kind !== 'character' && card.kind !== 'creature')) return [];
      const name = nameIn(card, subject.name);
      const image = name && visibleRow(db, ownerId, 'image', card.heroImageId)?.data;
      if (!name || !image || image.blurOnly || isOldDrawing.get(image.id, painter)) return [];
      const deps = [...new Set([...image.deps, ...card.textDeps.name, ...card.textDeps.aliases])];
      const place = text.indexOf(` ${normalizeText(name)} `);
      return [{ portrait: { name, imageId: image.id, description: image.description, deps }, place }];
    })
    .sort((a, b) => a.place - b.place)
    .slice(0, MAX_PORTRAITS)
    .map(({ portrait }) => portrait);
};
