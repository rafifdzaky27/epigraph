import type { Chapter } from '../entities';
import type { ChapterKind } from '../enums';
import { normalizeText } from './quotes';

type Ordered = Pick<Chapter, 'ord'>;
type Labelled = Pick<Chapter, 'kind' | 'number' | 'ord'>;
type Readable = Labelled & Pick<Chapter, 'id' | 'read'>;

const NAMES: Record<ChapterKind, string> = {
  prelude: 'Prelude',
  prologue: 'Prologue',
  chapter: 'Chapter',
  interlude: 'Interlude',
  epilogue: 'Epilogue',
  other: 'Section',
};

export const byReadingOrder = (a: Ordered, b: Ordered): number => a.ord - b.ord;

export const inReadingOrder = <T extends Ordered>(chapters: readonly T[]): T[] =>
  [...chapters].sort(byReadingOrder);

/** "Chapter 46", "Interlude 3", "Prologue". Never contains the title, so it is always safe to show. */
export const chapterLabel = (chapter: Labelled): string => {
  const name = NAMES[chapter.kind];
  if (chapter.number !== null) return `${name} ${chapter.number}`;
  return chapter.kind === 'other' || chapter.kind === 'chapter' ? `${name} ${chapter.ord + 1}` : name;
};

/** "Chapter 46: The Title" when the title is known, or else the label alone. */
export const chapterHeading = (chapter: Labelled & Pick<Chapter, 'title'>): string =>
  chapter.title ? `${chapterLabel(chapter)}: ${chapter.title}` : chapterLabel(chapter);

export const partLabel = (part: number): string => `Part ${part}`;

export const readChapters = <T extends Readable>(chapters: readonly T[]): T[] =>
  inReadingOrder(chapters).filter((chapter) => chapter.read);

/** The last read chapter in reading order. Earlier ones may have been skipped. */
export const furthestRead = <T extends Readable>(chapters: readonly T[]): T | null =>
  readChapters(chapters).at(-1) ?? null;

/** The first unread chapter after the furthest read one, for "Mark chapter 47 as read". */
export const nextToRead = <T extends Readable>(chapters: readonly T[]): T | null => {
  const last = furthestRead(chapters);
  return (
    inReadingOrder(chapters).find((chapter) => !chapter.read && (!last || chapter.ord > last.ord)) ?? null
  );
};

/** Unread chapters before the furthest read one. */
export const skippedChapters = <T extends Readable>(chapters: readonly T[]): T[] => {
  const last = furthestRead(chapters);
  return last ? inReadingOrder(chapters).filter((chapter) => !chapter.read && chapter.ord < last.ord) : [];
};

/**
 * "Prologue to Chapter 46", or "the 31 chapters you have ticked" when chapters in between are missing.
 * Null when nothing is read.
 */
export const scopeLabel = (chapters: readonly Readable[]): string | null => {
  const read = readChapters(chapters);
  const first = read[0];
  const last = read.at(-1);
  if (!first || !last) return null;
  const inRange = chapters.filter((chapter) => chapter.ord >= first.ord && chapter.ord <= last.ord).length;
  if (inRange > read.length) return `the ${read.length} chapters you have ticked`;
  return first === last ? chapterLabel(first) : `${chapterLabel(first)} to ${chapterLabel(last)}`;
};

/**
 * The same for a question about a series: "Book 1 and Book 2 up to Chapter 12". While only the book itself is begun,
 * its chapters alone say enough. Null when nothing is read.
 */
export const seriesScopeLabel = (
  /** In the order of the series. The name of a book on its own is not needed. */
  books: readonly { name: string | null; isHere: boolean; chapters: readonly Readable[] }[],
): string | null => {
  const begun = books.filter(({ chapters }) => chapters.some((chapter) => chapter.read));
  const [only] = begun;
  if (!only) return null;
  if (begun.length === 1 && only.isHere) return scopeLabel(only.chapters);
  const parts = begun.map(({ name, chapters }) => {
    const read = readChapters(chapters);
    const last = read.at(-1);
    if (!last || read.length === chapters.length) return `${name}`;
    const before = chapters.filter((chapter) => chapter.ord <= last.ord).length;
    return before > read.length
      ? `${read.length} chapters of ${name}`
      : `${name} up to ${chapterLabel(last)}`;
  });
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);
};

/** The line above the question field, for example "Answers use Prologue to Chapter 46". */
export const scopeSentence = (scope: string): string => `Answers use ${scope}`;

/**
 * What to tick for a position sent by a reading app. A position inside a chapter means that the chapter is
 * not finished, so only the unread chapters before it are suggested.
 */
export const suggestTicks = <T extends Readable>(
  chapters: readonly T[],
  position: { chapterId: string },
): T[] => {
  const current = chapters.find((chapter) => chapter.id === position.chapterId);
  if (!current) return [];
  return inReadingOrder(chapters).filter((chapter) => !chapter.read && chapter.ord < current.ord);
};

/** The chapters that `read.tick_up_to` ticks, the given one included. */
export const chaptersUpTo = <T extends Readable>(chapters: readonly T[], chapterId: string): T[] => {
  const target = chapters.find((chapter) => chapter.id === chapterId);
  if (!target) return [];
  return inReadingOrder(chapters).filter((chapter) => !chapter.read && chapter.ord <= target.ord);
};

/** The only sentence shown for a question the read chapters do not answer. */
export const notRevealedSentence = (asOf: string): string => `This has not been revealed as of ${asOf}.`;

/** What a book is called beside the others of its series. */
export const bookName = (book: { title: string; seriesNumber: number | null }): string =>
  book.seriesNumber === null ? book.title : `Book ${book.seriesNumber}`;

/** Two catalogues rarely write a series the same way: "The Harrow Quay Series" and "Harrow Quay". */
export const isSameSeries = (a: string, b: string): boolean => {
  const plain = (name: string) =>
    normalizeText(name)
      .replace(/^the /, '')
      .replace(/ (series|saga|trilogy)$/, '');
  return plain(a) === plain(b);
};

/** Names a chapter in prompts. `book` is the position in the series and is left out for the current book. */
export const chapterKey = (ord: number, book?: number): string =>
  book === undefined ? `ch-${ord}` : `book-${book}-ch-${ord}`;

export const parseChapterKey = (key: string): { ord: number; book: number | null } | null => {
  const match = /^(?:book-(\d+(?:\.\d+)?)-)?ch-(\d+)$/.exec(key.trim());
  return match ? { ord: Number(match[2]), book: match[1] === undefined ? null : Number(match[1]) } : null;
};
