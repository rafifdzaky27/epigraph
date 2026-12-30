import {
  type BookText,
  type Chapter,
  furthestRead,
  type Id,
  type LocalPlace,
  nextToRead,
  type ReadingPlace,
} from '@epigraph/shared';
import { thisDevice } from '../../data';
import type { Goal } from './view';

/** Another device has to be further by so much of the book, about a page or two. */
const FURTHER = 0.002;

export interface Start {
  goal: Goal;
  /** Where another device is, when it is further than this one. */
  further: ReadingPlace | null;
}

/**
 * True for a place that the ticks have left behind: after it was saved, a later chapter was marked as read,
 * because the reader went on in another app or on paper.
 */
const isLeftBehind = (place: { chapterId: Id; at: string }, chapters: readonly Chapter[]): boolean => {
  const last = furthestRead(chapters);
  const chapter = chapters.find(({ id }) => id === place.chapterId);
  return Boolean(last?.readAt && chapter && last.ord > chapter.ord && last.readAt > place.at);
};

/** Where reading goes on, or null when the reader has not opened the book here. This device comes first. */
export const lastPlace = <Local extends LocalPlace, Other extends ReadingPlace>(
  chapters: readonly Chapter[],
  local: Local | null,
  other: Other | null | undefined,
): Local | Other | null => {
  const place = local ?? other ?? null;
  return place && !isLeftBehind(place, chapters) ? place : null;
};

/** Where the book opens. */
export const startOf = ({
  text,
  chapters,
  asked,
  local,
  place,
}: {
  text: BookText;
  chapters: readonly Chapter[];
  /** The chapter that a link names. */
  asked: Id | null;
  local: LocalPlace | null;
  place: ReadingPlace | null;
}): Start | null => {
  const known = (id: Id | undefined | null) =>
    text.chapters.find(({ chapterId }) => chapterId === id)?.chapterId;
  const chosen = known(asked);
  if (chosen) return { goal: { chapterId: chosen, offset: 0 }, further: null };
  const mine = local && known(local.chapterId) ? local : null;
  const theirs = place && known(place.chapterId) ? place : null;
  const last = lastPlace(chapters, mine, theirs);
  if (last) {
    const isFurther =
      mine !== null &&
      theirs !== null &&
      theirs.deviceId !== thisDevice().id &&
      theirs.at > mine.at &&
      theirs.share > mine.share + FURTHER;
    return { goal: { chapterId: last.chapterId, offset: last.offset }, further: isFurther ? theirs : null };
  }
  const first = known(nextToRead(chapters)?.id) ?? text.chapters[0]?.chapterId;
  return first ? { goal: { chapterId: first, offset: 0 }, further: null } : null;
};
