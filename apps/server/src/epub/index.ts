import { ApiError, type ChapterKind } from '@epigraph/shared';
import { openArchive } from './archive';
import { splitChapters } from './chapters';
import { extractContent } from './content';
import { decodeText, parseMarkup } from './markup';
import { readPackage } from './package';
import { readPictures } from './pictures';

export { kosyncDocument } from './kosync';

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BYTES = 48 * 1024 * 1024;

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

const read = async (path: string): Promise<ParsedEpub> => {
  const archive = await openArchive(path);
  try {
    const pkg = await readPackage(archive);
    const size = pkg.spine.reduce((sum, item) => sum + archive.size(item.path), 0);
    if (size > MAX_TEXT_BYTES) throw new ApiError('file_too_large');

    const docs = [];
    for (const item of pkg.spine) {
      const source = decodeText(await archive.read(item.path, MAX_DOCUMENT_BYTES));
      const content = extractContent(parseMarkup(source, 'html'), item.path);
      docs.push({ ...item, content });
    }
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

/**
 * Reads an EPUB 2 or 3 file. The file is not trusted: sizes and counts are limited, paths stay inside the
 * archive, and nothing is loaded from the network. Throws `ApiError` with epub_drm, epub_invalid,
 * epub_no_chapters or file_too_large.
 */
export const parseEpub = async (path: string): Promise<ParsedEpub> => {
  try {
    return await read(path);
  } catch (error) {
    // Errors of the system, like a full disk, say nothing about the book.
    if (error instanceof ApiError || (error instanceof Error && 'syscall' in error)) throw error;
    throw new ApiError('epub_invalid');
  }
};
