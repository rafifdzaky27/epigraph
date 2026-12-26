import type { Id, RecapBody } from '@epigraph/shared';
import type { Db } from '../db/index';
import { DRAWING_VERSION, type PictureWish } from '../pipeline/wishes';

/**
 * Wishes of a recap whose drawing was made before the current `DRAWING_VERSION`. What the reader changed is not
 * among them. An old drawing stays in its place until there is a new one.
 */
export const oldDrawings = (db: Db, recapId: Id, body: RecapBody, wishes: PictureWish[]): PictureWish[] => {
  const isDrawn = db.prepare<[Id], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'ai'").pluck();
  const isEdited = db
    .prepare<[Id, Id], 1>('SELECT 1 FROM recap_edits WHERE recap_id = ? AND block_id = ?')
    .pluck();
  return wishes.filter(({ blockId, drawing, drawn }) => {
    const block = body.blocks.find(({ id }) => id === blockId);
    if (!drawing || drawn === DRAWING_VERSION || block?.type !== 'picture') return false;
    return isDrawn.get(block.imageId) !== undefined && isEdited.get(recapId, blockId) === undefined;
  });
};
