import { readFile } from 'node:fs/promises';
import type { Id, RecapBody } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import type { JobRun } from '../jobs/index';
import { areTicked } from '../pipeline/evidence';
import { JUDGE_VERSION, type PictureWish, pictureWishes } from '../pipeline/wishes';
import type { Services } from '../services';
import { checkPictures, USABLE_FIT } from './check';
import { isAmong, paintingOf, paintingsNear } from './same';
import { wishSubject } from './subject';

/** Wishes whose fan art was judged by the rules before the current `JUDGE_VERSION`, and that nobody changed. */
export const oldFinds = (db: Db, recapId: Id, body: RecapBody, wishes: PictureWish[]): PictureWish[] => {
  const isFanArt = db.prepare<[Id], 1>("SELECT 1 FROM images WHERE id = ? AND origin = 'fanart'").pluck();
  const isEdited = db
    .prepare<[Id, Id], 1>('SELECT 1 FROM recap_edits WHERE recap_id = ? AND block_id = ?')
    .pluck();
  return wishes.filter(({ blockId, subject, found, judged }) => {
    if (!found || judged === JUDGE_VERSION || subject === 'character') return false;
    const isInPlace = body.blocks.some(
      (block) => block.type === 'picture' && block.id === blockId && block.imageId === found,
    );
    return isInPlace && isFanArt.get(found) !== undefined && isEdited.get(recapId, blockId) === undefined;
  });
};

/**
 * Looks once more at the fan art of a recap from before the current rules. What a recap nearby shows too, or what
 * is poor twice, goes, and its moment is searched again. Once is not enough, because the AI is not always of the
 * same opinion, and a good picture is rare.
 */
export const judgeFinds = async (
  services: Services,
  run: JobRun,
  recap: { id: Id; bookId: Id; chapterId: Id },
  body: RecapBody,
): Promise<void> => {
  const { db, files } = services;
  const old = oldFinds(db, recap.id, body, pictureWishes(db, run.ownerId, recap.id));
  if (old.length === 0) return;
  const fileOf = db
    .prepare<[Id], string>(
      'SELECT f.sha256 FROM images i JOIN files f ON f.id = i.screen_file_id WHERE i.id = ?',
    )
    .pluck();
  const poor = new Set<Id>();
  for (const wish of old) {
    run.signal.throwIfAborted();
    const file = wish.found && fileOf.get(wish.found);
    if (!file || !areTicked(db, run.ownerId, wish.deps)) continue;
    const data = await readFile(files.path(file));
    const painting = await paintingOf(data);
    const near = await paintingsNear(services, run.ownerId, recap, wish.blockId);
    const isPoor = async () => {
      const subject = wishSubject(db, run.ownerId, recap, wish);
      const options = { signal: run.signal };
      const [verdict] = await checkPictures(services, run.ownerId, subject, [{ data, title: null }], options);
      return verdict !== undefined && verdict.fit < USABLE_FIT;
    };
    if ((await isAmong(painting, near)) || ((await isPoor()) && (await isPoor()))) {
      poor.add(wish.blockId);
    }
  }
  const judged = new Set(old.map(({ blockId }) => blockId));
  transact(db, () => {
    const json = db.prepare<[Id], string>('SELECT body FROM recaps WHERE id = ?').pluck().get(recap.id);
    if (!json) return;
    const now = JSON.parse(json) as RecapBody;
    const blocks = now.blocks.filter(({ id }) => !poor.has(id));
    const wishes = pictureWishes(db, run.ownerId, recap.id).map((wish): PictureWish => {
      if (!judged.has(wish.blockId)) return wish;
      if (!poor.has(wish.blockId)) return { ...wish, judged: JUDGE_VERSION };
      const { found, searched: _, ...rest } = wish;
      return { ...rest, refused: [...(wish.refused ?? []), ...(found ? [found] : [])] };
    });
    db.prepare('UPDATE recaps SET body = ?, wishes = ?, rev = ? WHERE id = ?').run(
      JSON.stringify({ ...now, blocks }),
      JSON.stringify(wishes),
      nextRev(db, run.ownerId),
      recap.id,
    );
  });
};
