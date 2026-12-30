import { ApiError, type ChapterKind } from '@epigraph/shared';
import { type Archive, openArchive } from './archive';
import { type ChapterText, toChapterTexts } from './book-text';
import { type Doc, splitChapters } from './chapters';
import { extractContent } from './content';
import { type LookOf, readLooks } from './look';
import { decodeText, parseMarkup } from './markup';
import { type Package, readPackage } from './package';
import { measurePictures, readPicture, readPictures } from './pictures';

export type { ChapterText, TextPiece } from './book-text';
export { kosyncDocument } from './kosync';

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BYTES = 48 * 1024 * 1024;
const MAX_STYLES_BYTES = 1024 * 1024;
const MAX_STYLE_SHEETS = 50;

export interface ParsedChapter {
  ord: number;
  kind: ChapterKind;
  number: number | null;
  /** Without the number, for example "The Ledger" for the entry "1: The Ledger". */
  title: string | null;
  part: number | null;
  partTitle: string | null;
  /** False for title pages, notes and advertisements. */
  included: boolean;
  /** Paragraphs separated by one empty line. */
  text: string;
  words: number;
  spineIndex: number;
  anchor: string | null;
}

export interface ParsedImage {
  /** Path inside the EPUB. */
  href: string;
  mime: string;
  data: Uint8Array;
  isCover: boolean;
  alt: string | null;
  /**
   * `ord` of the chapter that unlocks the picture. A picture between two chapters belongs to the later one.
   * Null for the cover and for pictures without an included chapter after them.
   */
  chapterOrd: number | null;
}

export interface ParsedEpub {
  title: string;
  author: string | null;
  language: string | null;
  series: { name: string; number: number | null } | null;
  chapters: ParsedChapter[];
  /** Without decorations. */
  images: ParsedImage[];
}

const readDocs = async (archive: Archive, pkg: Package, lookOf?: LookOf): Promise<Doc[]> => {
  const size = pkg.spine.reduce((sum, item) => sum + archive.size(item.path), 0);
  if (size > MAX_TEXT_BYTES) throw new ApiError('file_too_large');
  const docs: Doc[] = [];
  for (const item of pkg.spine) {
    const source = decodeText(await archive.read(item.path, MAX_DOCUMENT_BYTES));
    docs.push({ ...item, content: extractContent(parseMarkup(source, 'html'), item.path, lookOf) });
  }
  return docs;
};

const read = async (path: string): Promise<ParsedEpub> => {
  const archive = await openArchive(path);
  try {
    const pkg = await readPackage(archive);
    const docs = await readDocs(archive, pkg);
    const { chapters, pictures } = splitChapters(pkg.toc, docs);
    if (!chapters.some((chapter) => chapter.included)) throw new ApiError('epub_no_chapters');

    const images = await readPictures(
      archive,
      pkg,
      docs.map((doc) => doc.content),
      pictures,
    );
    const { title, author, language, series } = pkg;
    return { title, author, language, series, chapters, images };
  } finally {
    archive.close();
  }
};

/** Errors of the system, like a full disk, say nothing about the book. */
const blameFile = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ApiError || (error instanceof Error && 'syscall' in error)) throw error;
    throw new ApiError('epub_invalid');
  }
};

/**
 * Reads an EPUB 2 or 3 file. The file is not trusted: sizes and counts are limited, paths stay inside the
 * archive, and nothing is loaded from the network. Throws `ApiError` with epub_drm, epub_invalid,
 * epub_no_chapters or file_too_large.
 */
export const parseEpub = (path: string): Promise<ParsedEpub> => blameFile(() => read(path));

const readSheets = async (archive: Archive, pkg: Package): Promise<string[]> => {
  const sheets: string[] = [];
  for (const { path, mime } of pkg.manifest.values()) {
    if (mime !== 'text/css' || !archive.has(path) || archive.size(path) > MAX_STYLES_BYTES) continue;
    if (sheets.length < MAX_STYLE_SHEETS) sheets.push(decodeText(await archive.read(path, MAX_STYLES_BYTES)));
  }
  return sheets;
};

/**
 * Reads the same chapters again as they look on paper: with slanted words, breaks between scenes and pictures in
 * their places. Every chapter that `parseEpub` finds is there, in the same order.
 */
export const readEpubText = (path: string): Promise<ChapterText[]> =>
  blameFile(async () => {
    const archive = await openArchive(path);
    try {
      const pkg = await readPackage(archive);
      const docs = await readDocs(archive, pkg, readLooks(await readSheets(archive, pkg)));
      const sizes = await measurePictures(
        archive,
        docs.map((doc) => doc.content),
      );
      // The cover is on the shelf already.
      if (pkg.coverPath) sizes.delete(pkg.coverPath);
      return toChapterTexts(splitChapters(pkg.toc, docs), sizes);
    } finally {
      archive.close();
    }
  });

/** One picture of `readEpubText`, or null when the file does not have it. */
export const readEpubPicture = (path: string, href: string) =>
  blameFile(async () => {
    const archive = await openArchive(path);
    try {
      return await readPicture(archive, href);
    } finally {
      archive.close();
    }
  });
