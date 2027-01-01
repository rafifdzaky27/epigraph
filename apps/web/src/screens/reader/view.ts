import type { BookText, ChapterPages, Id } from '@epigraph/shared';
import type { ReactNode, Ref } from 'react';
import type { Layout } from './layout';
import type { NameIndex } from './names';

/** A place to open. A new object goes there, also when it names the same place. */
export interface Goal {
  chapterId: Id;
  /** Infinity is the last page of the chapter. */
  offset: number;
}

/** What the reader has in front of them. */
export interface Seen {
  chapterId: Id;
  /** The first character on the page. */
  offset: number;
  /** The first character that is no longer on it. */
  end: number;
  /** Pages of the chapter before this one. Null where the text scrolls. */
  pagesBefore: number | null;
  /** False for the first page after opening the book or a jump. */
  isTurned: boolean;
}

/** Something that was tapped, as an event or as the end of a touch. */
export interface Tapped {
  target: EventTarget | null;
  clientX: number;
  clientY: number;
}

export interface ViewHandle {
  turn(by: 1 | -1): void;
}

/** The same for turning pages and for scrolling. */
export interface ViewProps {
  ref: Ref<ViewHandle>;
  book: BookText;
  layout: Layout;
  /** Changes when the same text has to be measured again. */
  measureKey: string;
  goal: Goal;
  names: NameIndex;
  labelOf(chapterId: Id): string;
  /** What stands after the last line of a chapter. */
  endOf(chapter: ChapterPages): ReactNode;
  /** What stands beside the text. */
  besideOf(chapter: ChapterPages, measureKey: string): ReactNode;
  /** A chapter was laid out and fills so many pages. */
  onMeasured(chapterId: Id, pages: number): void;
  onSeen(seen: Seen): void;
  /** True when the tap opened something or closed something. */
  onTap(tapped: Tapped): boolean;
  /** A tap on nothing in particular. */
  onToggleBars(): void;
}

export const hasSelection = (): boolean => {
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString().trim() !== '';
};

/** iOS keeps selected words selected under everything that opens, and every tap is for them until they are not. */
export const clearSelection = (): void => {
  if (hasSelection()) document.getSelection()?.removeAllRanges();
};
