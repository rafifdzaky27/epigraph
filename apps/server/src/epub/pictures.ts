import sharp from 'sharp';
import type { Archive } from './archive';
import type { PlacedPicture } from './chapters';
import type { Content } from './content';
import type { ParsedImage } from './index';
import type { Package } from './package';

const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
const MAX_ALL_PICTURES_BYTES = 150 * 1024 * 1024;
const MAX_PICTURES = 300;
const MAX_PIXELS = 50_000_000;

/** The type by content, because the manifest is not always right. SVG is left out on purpose. */
const sniff = (data: Buffer): string | null => {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))) return 'image/png';
  const start = data.subarray(0, 12).toString('latin1');
  if (start.startsWith('GIF8')) return 'image/gif';
  return start.startsWith('RIFF') && start.endsWith('WEBP') ? 'image/webp' : null;
};

const load = async (archive: Archive, path: string) => {
  if (!archive.has(path) || archive.size(path) > MAX_PICTURE_BYTES) return null;
  try {
    const data = await archive.read(path, MAX_PICTURE_BYTES);
    const mime = sniff(data);
    if (!mime) return null;
    const { width = 0, height = 0 } = await sharp(data).metadata();
    if (width < 1 || height < 1 || width * height > MAX_PIXELS) return null;
    return { data, mime, width, height };
  } catch {
    // One broken picture is not a broken book.
    return null;
  }
};

/** Dividers, drop caps and logos: tiny, very flat, or small and used again and again. */
const isOrnament = ({ width, height }: { width: number; height: number }, uses: number) =>
  Math.min(width, height) < 100 ||
  width * height < 30_000 ||
  Math.max(width, height) > 6 * Math.min(width, height) ||
  (uses >= 3 && width * height < 250_000);

const countUses = (documents: readonly Content[]): Map<string, number> => {
  const uses = new Map<string, number>();
  for (const { images } of documents) {
    for (const { path } of images) uses.set(path, (uses.get(path) ?? 0) + 1);
  }
  return uses;
};

export interface PictureSize {
  width: number;
  height: number;
  isOrnament: boolean;
}

/** Sizes of the pictures that stand in the text, by path. Broken ones are missing. */
export const measurePictures = async (
  archive: Archive,
  documents: readonly Content[],
): Promise<Map<string, PictureSize>> => {
  const sizes = new Map<string, PictureSize>();
  for (const [path, used] of countUses(documents)) {
    if (sizes.size >= MAX_PICTURES) break;
    const picture = await load(archive, path);
    if (!picture) continue;
    const { width, height } = picture;
    sizes.set(path, { width, height, isOrnament: isOrnament(picture, used) });
  }
  return sizes;
};

/** One picture as it lies in the file, with its type by content. */
export const readPicture = async (archive: Archive, path: string) => {
  const picture = await load(archive, path);
  return picture && { data: picture.data, mime: picture.mime };
};

export const readPictures = async (
  archive: Archive,
  { coverPath, coverGuess }: Package,
  documents: Content[],
  placed: PlacedPicture[],
): Promise<ParsedImage[]> => {
  const uses = countUses(documents);
  // Without a declared cover, a first page that is only a picture is the cover.
  const opening = documents[0];
  // Everybody sees the cover, so a picture from inside the story never becomes one because of its name.
  const guess = placed.find(({ path }) => path === coverGuess);
  const coverAt =
    coverPath ??
    (guess && !guess.beforeStory ? null : coverGuess) ??
    (opening?.blocks.length === 0 ? opening.images[0]?.path : undefined);

  const pictures: ParsedImage[] = [];
  const done = new Set<string>();
  let bytes = 0;
  if (coverAt) {
    const cover = await load(archive, coverAt);
    if (cover) {
      const { data, mime } = cover;
      pictures.push({ href: coverAt, mime, data, isCover: true, alt: null, chapterOrd: null });
      bytes += data.length;
    }
    done.add(coverAt);
  }

  for (const { path, alt, chapterOrd } of placed) {
    if (pictures.length >= MAX_PICTURES || done.has(path)) continue;
    done.add(path);
    const picture = await load(archive, path);
    if (!picture || isOrnament(picture, uses.get(path) ?? 1)) continue;
    bytes += picture.data.length;
    if (bytes > MAX_ALL_PICTURES_BYTES) break;
    const { data, mime } = picture;
    pictures.push({ href: path, mime, data, isCover: false, alt, chapterOrd });
  }
  return pictures;
};
