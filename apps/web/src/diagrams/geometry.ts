export interface Point {
  x: number;
  y: number;
}

/** `x` and `y` are the top left corner. */
export interface Box extends Point {
  w: number;
  h: number;
}

export type Segment = readonly [Point, Point];

/** Average width of a letter of the interface font. Slightly generous, so that text never meets a line. */
const LETTER = 0.56;

export const textWidth = (text: string, size: number): number => text.length * size * LETTER;

/** Size of a text that wraps at words and is cut after `maxLines`. */
export const textSize = (
  text: string,
  size: number,
  maxWidth: number,
  maxLines = 2,
): { w: number; h: number; lines: number } => {
  let lines = 1;
  let current = 0;
  let widest = 0;
  for (const word of text.split(/\s+/)) {
    const width = textWidth(word, size);
    const joined = current === 0 ? width : current + size * LETTER + width;
    if (joined <= maxWidth || current === 0) {
      current = joined;
    } else {
      lines += 1;
      current = width;
    }
    // A single word that is too long breaks inside.
    while (current > maxWidth) {
      widest = maxWidth;
      lines += 1;
      current -= maxWidth;
    }
    widest = Math.max(widest, current);
  }
  const shown = Math.min(lines, maxLines);
  // The estimate is generous. Real text may put more words on a line, up to the whole width.
  return { w: lines > 1 ? maxWidth : widest, h: Math.ceil(shown * size * 1.2), lines: shown };
};

export const centred = (at: Point, w: number, h: number): Box => ({ x: at.x - w / 2, y: at.y - h / 2, w, h });

export const overlaps = (a: Box, b: Box, gap = 0): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** The part of the line from `a` to `b` inside a box, as shares of its length. Null when it misses the box. */
export const crossing = (a: Point, b: Point, box: Box): readonly [number, number] | null => {
  let from = 0;
  let to = 1;
  const sides: [number, number, number, number][] = [
    [a.x, b.x - a.x, box.x, box.x + box.w],
    [a.y, b.y - a.y, box.y, box.y + box.h],
  ];
  for (const [start, delta, low, high] of sides) {
    if (delta === 0) {
      if (start < low || start > high) return null;
      continue;
    }
    const first = (low - start) / delta;
    const second = (high - start) / delta;
    from = Math.max(from, Math.min(first, second));
    to = Math.min(to, Math.max(first, second));
  }
  return from < to ? [from, to] : null;
};

export const along = (a: Point, b: Point, share: number): Point => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});

/** A line between two nodes that leaves their points and names free, and stops around whatever is in `gaps`. */
export const connect = (
  a: Point,
  b: Point,
  around: { a: readonly Box[]; b: readonly Box[]; gaps?: readonly Box[] },
): Segment[] => {
  const start = Math.max(0, ...around.a.map((box) => crossing(a, b, box)?.[1] ?? 0));
  const end = Math.min(1, ...around.b.map((box) => crossing(a, b, box)?.[0] ?? 1));
  const gaps = (around.gaps ?? [])
    .flatMap((box) => {
      const gap = crossing(a, b, box);
      return gap ? [gap] : [];
    })
    .sort((first, second) => first[0] - second[0]);
  const parts: Segment[] = [];
  let from = start;
  for (const [low, high] of [...gaps, [end, 1] as const]) {
    const to = Math.min(low, end);
    if (to - from > 0.01) parts.push([along(a, b, from), along(a, b, to)]);
    from = Math.max(from, high);
  }
  return parts;
};
