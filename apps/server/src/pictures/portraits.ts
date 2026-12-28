import { type Id, normalizeText } from '@epigraph/shared';
import type { Db } from '../db/index';
import { visibleIds, visibleRow } from '../db/visible';
import { hasWrongFace } from './ratings';
import { nameIn, pointsOf } from './recap-pictures';
import { inTimeOf, type Subject } from './subject';

/** More than these in one picture make every face less like its portrait. */
export const MAX_PORTRAITS = 4;
/** How many the text for the drawing may choose from. */
const MAX_OFFERED = 8;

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
 * The people and creatures who may be in a scene, with the pictures of their cards: first those in its name, then
 * those in the recap of its chapter, because a scene often says only "the father" or "a young man". Only what the
 * reader sees already. A drawing of an earlier service is left out, because nobody is meant to look like it.
 */
export const portraitsIn = (db: Db, ownerId: Id, subject: Subject, painter: string): Portrait[] =>
  // Somebody can look different later.
  inTimeOf(db, ownerId, subject, () => collectPortraits(db, ownerId, subject, painter));

const collectPortraits = (db: Db, ownerId: Id, subject: Subject, painter: string): Portrait[] => {
  const isOldDrawing = db
    .prepare<[Id, string], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'ai' AND drawn_by IS NOT ?")
    .pluck();
  const recaps = db
    .prepare<[Id, string], Id>(
      'SELECT id FROM recaps WHERE owner_id = ? AND chapter_id IN (SELECT value FROM json_each(?))',
    )
    .pluck()
    .all(ownerId, JSON.stringify(subject.chapterIds));
  const points = recaps.flatMap((id) => {
    const body = visibleRow(db, ownerId, 'recap', id)?.data.body;
    return body ? [pointsOf(body)] : [];
  });
  const text = [subject.name, ...points].join('\n');
  const words = ` ${normalizeText(text)} `;
  return (visibleIds(db, ownerId, subject.bookId).card ?? [])
    .flatMap((id) => {
      const card = visibleRow(db, ownerId, 'card', id)?.data;
      if (!card?.heroImageId || (card.kind !== 'character' && card.kind !== 'creature')) return [];
      const name = nameIn(card, subject.name) ?? nameIn(card, text);
      const image = name && visibleRow(db, ownerId, 'image', card.heroImageId)?.data;
      if (!name || !image || image.blurOnly || isOldDrawing.get(image.id, painter)) return [];
      if (hasWrongFace(db, image.id)) return [];
      const deps = [...new Set([...image.deps, ...card.textDeps.name, ...card.textDeps.aliases])];
      const place = words.indexOf(` ${normalizeText(name)} `);
      return [{ portrait: { name, imageId: image.id, description: image.description, deps }, place }];
    })
    .sort((a, b) => a.place - b.place)
    .slice(0, MAX_OFFERED)
    .map(({ portrait }) => portrait);
};
