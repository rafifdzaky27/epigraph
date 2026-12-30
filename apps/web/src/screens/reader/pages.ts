import { type ChapterPages, type Id, lengthOf } from '@epigraph/shared';
import { useCallback, useMemo, useState } from 'react';
import { readItem, writeItem } from '../../ui';
import type { Layout } from './layout';

/** Lines of the title of a chapter and of the buttons at its end. */
const EXTRA_LINES = 16;
/** Width of a usual letter of a text, in font sizes. */
const LETTER = 0.45;

/** About how many pages a chapter fills. Good to a few percent, and far cheaper than laying out a whole book. */
export const estimatePages = ({ pieces }: ChapterPages, layout: Layout): number => {
  const letters = layout.width / (layout.fontSize * LETTER);
  let lines = EXTRA_LINES;
  for (const piece of pieces) {
    if (piece.type === 'text') lines += Math.ceil((piece.text.length + 3) / letters) + (piece.gap ? 1 : 0);
    else if (piece.type === 'break') lines += 3;
    else {
      const shrink = Math.min(1, layout.width / piece.width);
      lines += Math.min(layout.height, piece.height * shrink) / layout.lineHeight + 1;
    }
  }
  return Math.max(1, lines / (layout.height / layout.lineHeight));
};

export interface BookPages {
  total: number;
  /** Pages of a chapter. */
  of(chapterId: Id): number;
  /** Pages before a chapter. */
  before(chapterId: Id): number;
  /** The first character of each page of a chapter, once its pages were looked at one by one. */
  startsOf(chapterId: Id): readonly number[] | null;
}

/** The number of pages of a chapter, or the first character of each. */
export type Measured = number | readonly number[];
const countOf = (measured: Measured): number => (typeof measured === 'number' ? measured : measured.length);

/** Chapters that were laid out have their real count. The others are estimated, and those known correct the rest. */
export const countPages = (
  chapters: readonly ChapterPages[],
  layout: Layout,
  known: Readonly<Record<Id, Measured>>,
): BookPages => {
  const estimated = chapters.map((chapter) => estimatePages(chapter, layout));
  let real = 0;
  let guessed = 0;
  chapters.forEach(({ chapterId }, index) => {
    const measured = known[chapterId];
    if (measured === undefined) return;
    real += countOf(measured);
    guessed += estimated[index] ?? 0;
  });
  // A few short chapters say little about the rest.
  const factor = (real + 20) / (guessed + 20);
  const pages = new Map<Id, { before: number; count: number }>();
  let total = 0;
  chapters.forEach(({ chapterId }, index) => {
    const guess = Math.ceil(((estimated[index] ?? 1) * factor) / layout.across) * layout.across;
    const measured = known[chapterId];
    const count = measured === undefined ? Math.max(layout.across, guess) : countOf(measured);
    pages.set(chapterId, { before: total, count });
    total += count;
  });
  return {
    total,
    of: (id) => pages.get(id)?.count ?? 1,
    before: (id) => pages.get(id)?.before ?? 0,
    startsOf: (id) => {
      const measured = known[id];
      return measured === undefined || typeof measured === 'number' ? null : measured;
    },
  };
};

interface Stored {
  key: string;
  known: Record<Id, Measured>;
}
const storageKey = (bookId: Id) => `epigraph.pages.${bookId}`;

const readKnown = (bookId: Id, key: string): Record<Id, Measured> => {
  try {
    const stored = JSON.parse(readItem(storageKey(bookId)) ?? 'null') as Stored | null;
    return stored?.key === key ? stored.known : {};
  } catch {
    return {};
  }
};

/** Page numbers for the whole book. `report` takes what was found out about a chapter that was laid out. */
export const useBookPages = (bookId: Id, chapters: readonly ChapterPages[], layout: Layout) => {
  const [stored, setStored] = useState<Stored>({ key: '', known: {} });
  const known = useMemo(
    () => (stored.key === layout.key ? stored.known : readKnown(bookId, layout.key)),
    [stored, layout.key, bookId],
  );
  const report = useCallback(
    (key: string, chapterId: Id, measured: Measured) =>
      setStored((now) => {
        const before = now.key === key ? now.known : readKnown(bookId, key);
        const old = before[chapterId];
        // A plain number says nothing new about a chapter whose pages are known.
        const isOld = typeof measured === 'number' && old !== undefined && countOf(old) === measured;
        if (isOld) return now.key === key ? now : { key, known: before };
        const next = { key, known: { ...before, [chapterId]: measured } };
        writeItem(storageKey(bookId), JSON.stringify(next));
        return next;
      }),
    [bookId],
  );
  const pages = useMemo(() => countPages(chapters, layout, known), [chapters, layout, known]);
  return { pages, report };
};

/** The place that a page of the book number stands for, from 1. */
export const placeOfPage = (
  chapters: readonly ChapterPages[],
  pages: BookPages,
  page: number,
): { chapterId: Id; offset: number } | null => {
  const chapter = chapters.findLast(({ chapterId }) => pages.before(chapterId) < page) ?? chapters[0];
  if (!chapter) return null;
  const within = page - 1 - pages.before(chapter.chapterId);
  const start = pages.startsOf(chapter.chapterId)?.[within];
  if (start !== undefined) return { chapterId: chapter.chapterId, offset: start };
  const share = Math.max(0, within / pages.of(chapter.chapterId));
  return { chapterId: chapter.chapterId, offset: Math.round(share * lengthOf(chapter.pieces)) };
};

/** The page inside a chapter that a place is on, from 1. */
export const pageInChapter = (chapter: ChapterPages, pages: BookPages, offset: number): number => {
  const starts = pages.startsOf(chapter.chapterId);
  if (starts) return Math.max(1, starts.findLastIndex((start) => start <= offset) + 1);
  const count = pages.of(chapter.chapterId);
  const share = offset / Math.max(1, lengthOf(chapter.pieces));
  return Math.min(count, Math.floor(share * count) + 1);
};

/** How much of the whole book lies before a place, 0 to 1. The same on every device. */
export const shareOf = (
  chapters: readonly ChapterPages[],
  place: { chapterId: Id; offset: number },
): number => {
  let before = 0;
  let total = 0;
  for (const { chapterId, pieces } of chapters) {
    if (chapterId === place.chapterId) before = total + place.offset;
    total += lengthOf(pieces);
  }
  return Math.min(1, before / Math.max(1, total));
};
