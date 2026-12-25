import type { Direction, PlacesDiagram } from '@epigraph/shared';
import type { Point } from './geometry';

const COMPASS: Partial<Record<Direction, Point>> = {
  north: { x: 0, y: -1 },
  northeast: { x: 1, y: -1 },
  east: { x: 1, y: 0 },
  southeast: { x: 1, y: 1 },
  south: { x: 0, y: 1 },
  southwest: { x: -1, y: 1 },
  west: { x: -1, y: 0 },
  northwest: { x: -1, y: -1 },
};
const BESIDE: Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const turn = ({ x, y }: Point): Point => ({ x: -y, y: x });
const add = (a: Point, b: Point, times = 1): Point => ({ x: a.x + b.x * times, y: a.y + b.y * times });
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const back = ({ x, y }: Point): Point => ({ x: 0 - x, y: 0 - y });

/** The direction itself, then steps that still point roughly that way and never run through another place. */
const stepsTowards = (step: Point): Point[] => [
  step,
  ...[1, 2, 3, 4].flatMap((n) => [
    add(add({ x: 0, y: 0 }, step, n + 1), turn(step)),
    add(add({ x: 0, y: 0 }, step, n + 1), back(turn(step))),
  ]),
];

export interface PlacesLayout {
  cols: number;
  rows: number;
  /** Column and row of each place. North is up. */
  cells: Map<string, Point>;
  /** True when at least one link has a compass direction. */
  compass: boolean;
  /** For each link: the direction in words when the drawing alone does not show it. */
  words: (string | null)[];
}

/** Places on a grid. Only stated directions decide where a place stands, other links are named in words. */
export const layoutPlaces = ({ places, links }: Pick<PlacesDiagram, 'places' | 'links'>): PlacesLayout => {
  const compass = links.some(({ direction }) => direction !== null && COMPASS[direction]);
  const stepOf = (direction: Direction | null): Point | null => {
    if (direction === null) return null;
    // Up means north as soon as the drawing has a compass direction, so "above" may not use it then.
    if (!compass && direction === 'above') return { x: 0, y: -1 };
    if (!compass && direction === 'below') return { x: 0, y: 1 };
    return COMPASS[direction] ?? null;
  };

  const cells = new Map<string, Point>();
  const free = (cell: Point) => ![...cells.values()].some((used) => same(used, cell));
  const place = (id: string, from: Point, step: Point | null) => {
    const options = step ? stepsTowards(step) : BESIDE;
    let cell = options.map((option) => add(from, option)).find(free);
    for (let far = 2; !cell; far += 1) {
      cell = BESIDE.map((option) => add(from, option, far)).find(free);
    }
    cells.set(id, cell);
  };

  for (const { id } of places) {
    if (cells.has(id)) continue;
    // A part without a link to the rest starts to the right of everything.
    const right = Math.max(-2, ...[...cells.values()].map(({ x }) => x)) + 2;
    cells.set(id, { x: right, y: 0 });
    // Stated directions first, so that a vague link never takes the place of an exact one.
    for (let grew = true; grew; ) {
      grew = false;
      for (const exact of [true, false]) {
        const next = links.find(
          ({ from, to, direction }) =>
            cells.has(from) !== cells.has(to) && (stepOf(direction) !== null) === exact,
        );
        if (!next) continue;
        const step = stepOf(next.direction);
        const from = cells.get(next.from);
        const to = cells.get(next.to);
        if (to) place(next.from, to, step);
        else if (from) place(next.to, from, step && back(step));
        grew = true;
        break;
      }
    }
  }

  const words = links.map(({ from, to, direction }) => {
    if (direction === null) return null;
    const step = stepOf(direction);
    const a = cells.get(from);
    const b = cells.get(to);
    const drawn =
      step && a && b && stepsTowards(step).some((option) => same(option, { x: a.x - b.x, y: a.y - b.y }));
    return drawn ? null : direction.replace('_', ' ');
  });

  // Empty columns and rows only cost space.
  const ranks = (values: number[]) =>
    new Map([...new Set(values)].sort((a, b) => a - b).map((v, i) => [v, i]));
  const xs = ranks([...cells.values()].map(({ x }) => x));
  const ys = ranks([...cells.values()].map(({ y }) => y));
  return {
    cols: xs.size,
    rows: ys.size,
    cells: new Map([...cells].map(([id, { x, y }]) => [id, { x: xs.get(x) ?? 0, y: ys.get(y) ?? 0 }])),
    compass,
    words,
  };
};
