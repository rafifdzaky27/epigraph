/** The geometry of a sheet of paper that is folded over while it is turned. Everything is in pixels of the stage. */

export interface Point {
  x: number;
  y: number;
}

export interface Fold {
  /** The part of the sheet that still lies flat. */
  flat: Point[];
  /** The part that is folded over, where it lies when the sheet is turned completely. */
  back: Point[];
  /** Brings the folded part from there to where it is now, as `matrix()` takes it. */
  matrix: [number, number, number, number, number, number];
  /** Where the fold crosses the middle of the height. */
  x: number;
  /** How far the fold leans, in radians. */
  angle: number;
}

/** The part of a polygon on the inner side of a line. `side` is negative there. */
const cut = (points: readonly Point[], side: (point: Point) => number): Point[] =>
  points.flatMap((point, index) => {
    const next = points[(index + 1) % points.length] as Point;
    const [here, there] = [side(point), side(next)];
    const kept = here <= 0 ? [point] : [];
    if (here <= 0 === there <= 0) return kept;
    const share = here / (here - there);
    return [...kept, { x: point.x + (next.x - point.x) * share, y: point.y + (next.y - point.y) * share }];
  });

const box = (left: number, right: number, height: number): Point[] => [
  { x: left, y: 0 },
  { x: right, y: 0 },
  { x: right, y: height },
  { x: left, y: height },
];

/**
 * `spine` is where the sheet is bound: the left edge of the window for one page, the middle for two. `edge` is where
 * the free edge of the sheet is now: `width` while it lies flat, and as far on the other side of the spine once it is
 * turned. `lean` is how much further right the fold is at the bottom than at the middle, for each pixel of height.
 */
export const foldOf = (
  { width, height, spine }: { width: number; height: number; spine: number },
  edge: number,
  lean = 0,
): Fold => {
  const x = (width + Math.min(width, Math.max(2 * spine - width, edge))) / 2;
  const middle = height / 2;
  // The sheet stays bound over its whole height, and lies straight at both ends of the turn.
  const most = Math.min(x - spine, width - x) / Math.max(1, middle);
  const angle = -Math.atan(Math.max(-most, Math.min(most, lean)));
  const across = { x: Math.cos(angle), y: Math.sin(angle) };
  const side = (point: Point) => (point.x - x) * across.x + (point.y - middle) * across.y;
  const reach = 2 * (x * across.x + middle * across.y);
  const xx = 2 * across.x * across.x - 1;
  const xy = 2 * across.x * across.y;
  const yy = 1 - 2 * across.y * across.y;
  return {
    flat: cut(box(0, width, height), side),
    back: cut(box(spine, width, height), (point) => -side(point)).map((point) => ({
      x: 2 * spine - point.x,
      y: point.y,
    })),
    // Over the spine first, which is where a turned sheet lies, and then back over the fold.
    matrix: [xx, xy, -xy, yy, reach * across.x - 2 * spine * xx, reach * across.y - 2 * spine * xy],
    x,
    angle,
  };
};

export const apply = ([a, b, c, d, e, f]: Fold['matrix'], { x, y }: Point): Point => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});
