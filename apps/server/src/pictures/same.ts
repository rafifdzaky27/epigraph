import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import type { Id } from '@epigraph/shared';
import sharp from 'sharp';
import type { Services } from '../services';
import { recapsOf } from './recap-pictures';

const SIZE = 48;
const GRID = 12;
/** How much of one side may be cut off, as a part of the picture. */
const CUTS = [0, 0.06, 0.12, 0.18, 0.24];
/** Copies of one painting are at 0.87 or more, also with a frame or cut. Others reach 0.81. */
const SAME = 0.85;

/** The colours of a picture, 48 by 48 pixels. */
export type Painting = Buffer;

export const paintingOf = (data: Uint8Array): Promise<Painting> =>
  sharp(data).resize(SIZE, SIZE, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer();

/** A few points of a part of the picture, without its brightness and contrast. */
const pointsOf = (painting: Painting, left: number, top: number, right: number, bottom: number) => {
  const points = new Float32Array(GRID * GRID * 3);
  let sum = 0;
  for (let y = 0, at = 0; y < GRID; y++) {
    const row = Math.floor((top + ((bottom - top) * (y + 0.5)) / GRID) * SIZE);
    for (let x = 0; x < GRID; x++) {
      const column = Math.floor((left + ((right - left) * (x + 0.5)) / GRID) * SIZE);
      for (let colour = 0; colour < 3; colour++, at++) {
        const value = painting[(row * SIZE + column) * 3 + colour] as number;
        points[at] = value;
        sum += value;
      }
    }
  }
  const mean = sum / points.length;
  const length = Math.sqrt(points.reduce((total, value) => total + (value - mean) ** 2, 0)) || 1;
  return points.map((value) => (value - mean) / length);
};

const isPartOf = (part: Painting, whole: Painting): boolean => {
  const wanted = pointsOf(part, 0, 0, 1, 1);
  return CUTS.some((left) =>
    CUTS.some((top) =>
      CUTS.some((right) =>
        CUTS.some((bottom) => {
          const points = pointsOf(whole, left, top, 1 - right, 1 - bottom);
          return points.reduce((total, value, at) => total + value * (wanted[at] as number), 0) >= SAME;
        }),
      ),
    ),
  );
};

/**
 * True for two copies of one painting, also when one has a frame or was cut. The `phash` cannot tell that: such
 * copies can differ more than two plain portraits of different people.
 */
export const isSamePainting = (a: Painting, b: Painting): boolean => isPartOf(a, b) || isPartOf(b, a);

/** Compares with one after the other, and lets the server answer requests in between. */
export const isAmong = async (painting: Painting, others: readonly Painting[]): Promise<boolean> => {
  for (const other of others) {
    if (isSamePainting(painting, other)) return true;
    await setImmediate();
  }
  return false;
};

/** What the recaps nearby show, without the block that is looked at. */
export const paintingsNear = async (
  { db, files }: Services,
  ownerId: Id,
  recap: { id: Id; bookId: Id },
  exceptBlockId: Id,
): Promise<Painting[]> => {
  const all = recapsOf(db, ownerId, recap.bookId);
  const here = all.recaps.find(({ id }) => id === recap.id);
  if (!here) return [];
  const shown = all.recaps
    .filter((other) => !all.isFar(here, other))
    .flatMap((other) =>
      other.body.blocks.flatMap((block) =>
        block.type === 'picture' && block.id !== exceptBlockId ? (all.shownBy(other, block) ?? []) : [],
      ),
    );
  const fileOf = db
    .prepare<[Id], string>(
      'SELECT f.sha256 FROM images i JOIN files f ON f.id = i.thumb_file_id WHERE i.id = ? AND i.deleted_at IS NULL',
    )
    .pluck();
  const paintings = await Promise.all(
    [...new Set(shown)].map(async (id) => {
      const file = fileOf.get(id);
      // A copy that cannot be read is no reason to stop.
      return file ? readFile(files.path(file)).then(paintingOf, () => null) : null;
    }),
  );
  return paintings.filter((painting) => painting !== null);
};
