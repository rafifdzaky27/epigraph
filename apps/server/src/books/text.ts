import { ApiError, type BookPiece, type BookText, type Id, TEXT_VERSION } from '@epigraph/shared';
import type { Db } from '../db/index';
import { type ChapterText, readEpubPicture, readEpubText, type TextPiece } from '../epub/index';
import type { Services } from '../services';

/** The text of a book for the reading screen, made from its file. */

interface FoundText {
  text: ChapterText[];
  /** Paths of the pictures inside the file. Their place in the list is their number. */
  pictures: string[];
}

/** A device asks for the text and then for its pictures one by one. */
const KEPT_BOOKS = 2;
const kept = new Map<string, Promise<FoundText>>();

const findText = (path: string, sha256: string): Promise<FoundText> => {
  const known = kept.get(sha256);
  if (known) return known;
  const found = readEpubText(path).then((text) => {
    const paths = text.flatMap(({ pieces }) =>
      pieces.flatMap((piece) => (piece.type === 'picture' ? [piece.href] : [])),
    );
    return { text, pictures: [...new Set(paths)] };
  });
  kept.set(sha256, found);
  found.catch(() => kept.delete(sha256));
  for (const old of [...kept.keys()].slice(0, -KEPT_BOOKS)) kept.delete(old);
  return found;
};

const fileOf = (db: Db, ownerId: Id, bookId: Id): string => {
  const sha256 = db
    .prepare<[Id, Id], string>(
      "SELECT file_sha256 FROM books WHERE id = ? AND owner_id = ? AND state = 'active' AND deleted_at IS NULL",
    )
    .pluck()
    .get(bookId, ownerId);
  if (!sha256) throw new ApiError('not_found');
  return sha256;
};

const toPiece = (piece: TextPiece, pictures: readonly string[]): BookPiece => {
  if (piece.type === 'break') return piece;
  if (piece.type === 'picture') {
    const { alt, width, height } = piece;
    return { type: 'picture', file: pictures.indexOf(piece.href), alt, width, height };
  }
  const { text, styles, align, heading, inset, gap, flush } = piece;
  return {
    type: 'text',
    text,
    ...(styles.length > 0 && { styles: styles.map(({ start, end, style }) => [start, end, style]) }),
    ...(align !== 'start' && { align }),
    ...(heading && { heading }),
    ...(inset && { inset }),
    ...(gap && { gap }),
    ...(flush && { flush }),
  };
};

export const bookText = async (services: Services, ownerId: Id, bookId: Id): Promise<BookText> => {
  const { db, files } = services;
  const sha256 = fileOf(db, ownerId, bookId);
  const { text, pictures } = await findText(files.path(sha256), sha256);
  const chapters = db
    .prepare<
      [Id, Id],
      {
        id: Id;
        ord: number;
        title: string | null;
        part_ord: number | null;
        part_title: string | null;
        spine_index: number;
        anchor: string | null;
        text: string;
      }
    >(
      `SELECT id, ord, title, part_ord, part_title, spine_index, anchor, text FROM chapters
       WHERE book_id = ? AND owner_id = ? AND included = 1 ORDER BY ord`,
    )
    .all(bookId, ownerId);
  // The book was cut when it was added, maybe by an older version that counted other sections.
  const keyOf = (spineIndex: number, anchor: string | null) => `${spineIndex} ${anchor ?? ''}`;
  const byPlace = new Map(text.map((chapter) => [keyOf(chapter.spineIndex, chapter.anchor), chapter]));
  let part: number | null = null;
  return {
    bookId,
    version: TEXT_VERSION,
    chapters: chapters.map((row) => {
      const found = byPlace.get(keyOf(row.spine_index, row.anchor));
      const isNewPart = row.part_ord !== null && row.part_ord !== part;
      part = row.part_ord ?? part;
      return {
        chapterId: row.id,
        title: row.title,
        subtitles: found?.subtitles ?? [],
        part: isNewPart ? { number: row.part_ord as number, title: row.part_title } : null,
        pieces: found
          ? found.pieces.map((piece) => toPiece(piece, pictures))
          : row.text
              .split('\n\n')
              .flatMap((words) => (words ? [{ type: 'text' as const, text: words }] : [])),
      };
    }),
  };
};

export const bookPicture = async (
  services: Services,
  ownerId: Id,
  { id, version, file }: { id: Id; version: number; file: number },
): Promise<Response> => {
  const sha256 = fileOf(services.db, ownerId, id);
  const path = services.files.path(sha256);
  const href = version === TEXT_VERSION ? (await findText(path, sha256)).pictures[file] : undefined;
  const picture = href === undefined ? null : await readEpubPicture(path, href);
  if (!picture) throw new ApiError('not_found');
  return new Response(new Uint8Array(picture.data), {
    headers: {
      'content-type': picture.mime,
      'content-length': String(picture.data.length),
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
    },
  });
};
