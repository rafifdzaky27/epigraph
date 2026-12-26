import { type Id, type Image, newId, now } from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { setDeps } from '../db/visible';
import type { Services } from '../services';
import { type Prepared, preparePicture } from './prepare';

export interface NewImage {
  bookId: Id;
  origin: Image['origin'];
  data: Uint8Array;
  alwaysVisible: boolean;
  doubtful: boolean;
  chapterId: Id | null;
  /** Becomes the dependencies. Must not be empty unless `alwaysVisible` is true. */
  deps: Id[];
  description: string | null;
  artist: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  drawnBy?: string;
}

/** Columns that `images` and `picture_candidates` share. */
export interface PictureColumns {
  origin: Image['origin'];
  doubtful: 0 | 1;
  description: string | null;
  artist: string | null;
  source_name: string | null;
  source_url: string | null;
  width: number;
  height: number;
  phash: string | null;
  blur_file_id: Id;
  thumb_file_id: Id;
  screen_file_id: Id;
  original_file_id: Id;
  close_to_reference: 0 | 1;
  /** Name of the service that drew it. Null for what the app did not draw. */
  drawn_by: string | null;
}

export const PICTURE_COLUMNS = [
  'origin',
  'doubtful',
  'description',
  'artist',
  'source_name',
  'source_url',
  'width',
  'height',
  'phash',
  'blur_file_id',
  'thumb_file_id',
  'screen_file_id',
  'original_file_id',
  'close_to_reference',
  'drawn_by',
] as const satisfies (keyof PictureColumns)[];

export const columnList = PICTURE_COLUMNS.join(', ');
export const valueList = PICTURE_COLUMNS.map((name) => `:${name}`).join(', ');

/** Stores the four files of a picture. They stay unused until a row names them. */
export const storeFiles = async (
  { db, files }: Services,
  ownerId: Id,
  picture: Prepared,
): Promise<
  Pick<
    PictureColumns,
    'width' | 'height' | 'phash' | 'blur_file_id' | 'thumb_file_id' | 'screen_file_id' | 'original_file_id'
  >
> => {
  const put = async (data: Uint8Array, mime: string) => (await files.put(db, ownerId, data, mime)).id;
  return {
    width: picture.width,
    height: picture.height,
    phash: picture.phash,
    blur_file_id: await put(picture.blur, 'image/webp'),
    thumb_file_id: await put(picture.thumb, 'image/webp'),
    screen_file_id: await put(picture.screen, 'image/webp'),
    original_file_id: await put(picture.original, picture.mime),
  };
};

export interface ImageRow extends PictureColumns {
  bookId: Id;
  alwaysVisible: boolean;
  revealedAt: string | null;
  chapterId: Id | null;
  palette: string | null;
  deps: Id[];
}

/** Call it inside a transaction. */
export const insertImage = (db: Db, ownerId: Id, image: ImageRow, rev: number): Id => {
  if (!image.alwaysVisible && image.deps.length === 0) throw new Error('A picture needs its chapters');
  const id = newId();
  const { bookId, alwaysVisible, revealedAt, chapterId, palette, deps, ...columns } = image;
  db.prepare(
    `INSERT INTO images (id, owner_id, book_id, always_visible, user_revealed_at, chapter_id, palette, rev,
       created_at, ${columnList})
     VALUES (:id, :ownerId, :bookId, :alwaysVisible, :revealedAt, :chapterId, :palette, :rev, :at, ${valueList})`,
  ).run({
    ...columns,
    id,
    ownerId,
    bookId,
    alwaysVisible: alwaysVisible ? 1 : 0,
    revealedAt,
    chapterId,
    palette,
    rev,
    at: now(),
  });
  setDeps(db, 'image', id, deps);
  return id;
};

/** Like `storeImage`, for a picture that is decoded already. */
export const storePrepared = async (
  services: Services,
  ownerId: Id,
  image: Omit<NewImage, 'data'>,
  picture: Prepared,
): Promise<Id> => {
  const { db, events } = services;
  const stored = await storeFiles(services, ownerId, picture);
  const { id, rev } = transact(db, () => {
    const rev = nextRev(db, ownerId);
    const row: ImageRow = {
      ...stored,
      bookId: image.bookId,
      origin: image.origin,
      alwaysVisible: image.alwaysVisible,
      doubtful: image.doubtful ? 1 : 0,
      revealedAt: null,
      chapterId: image.chapterId,
      description: image.description,
      artist: image.artist,
      source_name: image.sourceName,
      source_url: image.sourceUrl,
      palette: JSON.stringify(picture.palette),
      close_to_reference: 0,
      drawn_by: image.drawnBy ?? null,
      deps: image.deps,
    };
    return { id: insertImage(db, ownerId, row, rev), rev };
  });
  events.publish(ownerId, { type: 'sync', rev });
  return id;
};

/** Makes the four variants and the palette, stores the files and adds the image row. Returns its id. */
export const storeImage = async (services: Services, ownerId: Id, image: NewImage): Promise<Id> =>
  storePrepared(services, ownerId, image, await preparePicture(image.data));

/** Adds a picture to a card. One that was only a reference becomes a picture of the gallery. */
export const addToCard = (
  db: Db,
  ownerId: Id,
  {
    cardId,
    imageId,
    role,
    fit = null,
  }: { cardId: Id; imageId: Id; role: 'gallery' | 'reference'; fit?: number | null },
  rev: number,
): void => {
  db.prepare(
    `INSERT INTO card_images (card_id, image_id, role, fit, created_at)
     VALUES (:cardId, :imageId, :role, :fit, :at)
     ON CONFLICT DO UPDATE SET role = excluded.role, fit = coalesce(excluded.fit, fit)
     WHERE excluded.role = 'gallery'`,
  ).run({ cardId, imageId, role, fit, at: now() });
  db.prepare('UPDATE cards SET rev = ? WHERE id = ? AND owner_id = ?').run(rev, cardId, ownerId);
};
