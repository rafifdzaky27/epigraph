import type { ChapterKind } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';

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

/**
 * Reads an EPUB 2 or 3 file. The file is not trusted: sizes and counts are limited, paths stay inside the
 * archive, and nothing is loaded from the network. Throws `ApiError` with epub_drm, epub_invalid,
 * epub_no_chapters or file_too_large.
 */
export const parseEpub = (_path: string): Promise<ParsedEpub> => notImplemented('epub parseEpub');

/** The partial MD5 that KOReader and Readest use as the name of a document. */
export const kosyncDocument = (_path: string): Promise<string> => notImplemented('epub kosyncDocument');
