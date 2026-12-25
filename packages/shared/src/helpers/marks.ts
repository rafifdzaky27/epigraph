import type { Mark, RichText } from '../content';

export interface MarkRequest {
  phrase: string;
  target: Mark['target'];
  targetId: string;
}

const WORD = /[\p{L}\p{N}]/u;

const findWhole = (text: string, phrase: string, from: number): number => {
  for (let at = text.indexOf(phrase, from); at >= 0; at = text.indexOf(phrase, at + 1)) {
    const before = text[at - 1];
    const after = text[at + phrase.length];
    if (!(before && WORD.test(before)) && !(after && WORD.test(after))) return at;
  }
  return -1;
};

/**
 * Turns phrases into marks. Pass the same `seen` set for all texts of one recap or answer, in reading
 * order, so that only the first mention of each target is marked.
 */
export const markText = (
  text: string,
  requests: readonly MarkRequest[],
  seen: Set<string> = new Set(),
): RichText => {
  const marks: Mark[] = [];
  // Longer phrases first, so that a full name wins over a part of it.
  for (const { phrase, target, targetId } of [...requests].sort(
    (a, b) => b.phrase.length - a.phrase.length,
  )) {
    if (phrase === '' || seen.has(targetId)) continue;
    let start = findWhole(text, phrase, 0);
    while (start >= 0 && marks.some((mark) => start < mark.end && start + phrase.length > mark.start)) {
      start = findWhole(text, phrase, start + 1);
    }
    if (start < 0) continue;
    seen.add(targetId);
    marks.push({ start, end: start + phrase.length, target, targetId });
  }
  return { text, marks: marks.sort((a, b) => a.start - b.start) };
};

export type Segment = { text: string; mark: Mark | null };

/** Splits a text at its marks for rendering. Broken or overlapping marks are ignored. */
export const splitMarks = ({ text, marks }: RichText): Segment[] => {
  const segments: Segment[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start < at || mark.end <= mark.start || mark.end > text.length) continue;
    if (mark.start > at) segments.push({ text: text.slice(at, mark.start), mark: null });
    segments.push({ text: text.slice(mark.start, mark.end), mark });
    at = mark.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at), mark: null });
  return segments;
};
