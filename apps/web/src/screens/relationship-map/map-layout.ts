import { connect, crossing, type Point, type Segment, textSize, textWidth } from '../../diagrams/geometry';
import { type PointStyle, pointBoxes } from '../../diagrams/Node';

export interface MapLine {
  to: string;
  segments: Segment[];
}

export interface MapNode {
  id: string;
  name: string;
  at: Point;
  look: PointStyle;
  detail?: string;
}

export interface MapDrawing {
  width: number;
  height: number;
  nodes: MapNode[];
  lines: MapLine[];
}

const SMALLEST_NAME = 13;

/** Makes a name smaller until it stands on two lines without a cut or a break inside a word. */
const fitName = (name: string, look: PointStyle): PointStyle => {
  const longest = name.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a));
  let { size } = look;
  while (
    size > SMALLEST_NAME &&
    (textWidth(longest, size) > look.maxWidth || textSize(name, size, look.maxWidth, 9).lines > 2)
  ) {
    size -= 1;
  }
  return { ...look, size };
};

/** How many people fit around one person on a phone. The list below the drawing has everyone. */
const MAX_AROUND = 10;
const COLUMN = 148;
const SPACE = 24;

/** From the upper edge of a point to the end of the text under it. */
const heightOf = (name: string, look: PointStyle) => {
  const boxes = pointBoxes({ x: 0, y: look.dot / 2 }, name, look);
  return Math.max(...boxes.map(({ y, h }) => y + h));
};

export interface Neighbour {
  id: string;
  name: string;
  label: string;
}

interface Shape {
  /** Width of the columns at the sides. */
  column: number;
  /** Between the person in the middle and the rows above and below. */
  air: number;
  /** People above, and below. */
  above: number;
  below: number;
}

/** Rows above and below the person in the middle, and a column on either side. */
const arrange = (
  subject: { id: string; name: string },
  others: readonly Neighbour[],
  width: number,
  { column, air, above, below }: Shape,
): MapDrawing & { hidden: number; uneven: number } => {
  const middleWidth = width - 2 * column - 16;
  const measure = (other: Neighbour, room: number) => {
    const maxWidth = Math.min(room, 160);
    const { w, lines } = textSize(other.label, 14, maxWidth, 5);
    const look = fitName(other.name, {
      dot: 56,
      size: 16,
      maxWidth,
      side: 'below',
      extra: lines,
      extraWidth: w,
    });
    return { other, look, height: heightOf(other.name, look) };
  };
  const centreLook = fitName(subject.name, {
    dot: 76,
    size: 18,
    maxWidth: Math.min(middleWidth, 200),
    side: 'below',
  });
  const centreHeight = heightOf(subject.name, centreLook);

  const inRow = (list: readonly Neighbour[]) =>
    list.map((other) => measure(other, middleWidth / Math.max(1, list.length) - (list.length > 1 ? 12 : 0)));
  const top = inRow(others.slice(0, above));
  const bottom = inRow(others.slice(others.length - below));
  const sides = others.slice(above, others.length - below);
  const half = Math.ceil(sides.length / 2);
  const columns = [sides.slice(0, half), sides.slice(half)].map((list) =>
    list.map((other) => measure(other, column - 6)),
  );
  const highest = (list: typeof top) => Math.max(...list.map(({ height }) => height));
  const tall = columns.map((list) => list.reduce((sum, { height }) => sum + height + SPACE, -SPACE));

  // 2 px for the ring around a picture.
  const centreTop = Math.max(
    2 + (top.length > 0 ? highest(top) + air : 0),
    (Math.max(...tall) - centreHeight) / 2 + 2,
  );
  const middle = centreTop + centreHeight / 2;
  const centre: Point = { x: width / 2, y: centreTop + centreLook.dot / 2 };

  const spots: { other: Neighbour; at: Point; look: PointStyle }[] = [];
  const add = ({ other, look }: ReturnType<typeof measure>, x: number, y: number) =>
    spots.push({ other, look, at: { x, y: y + look.dot / 2 } });
  const addRow = (list: typeof top, y: number) =>
    list.forEach((item, index) => {
      add(item, (width - middleWidth) / 2 + (middleWidth / list.length) * (index + 0.5), y);
    });
  addRow(top, centreTop - air - (top.length > 0 ? highest(top) : 0));
  columns.forEach((list, side) => {
    let y = middle - (tall[side] ?? 0) / 2;
    for (const item of list) {
      add(item, side === 0 ? column / 2 : width - column / 2, y);
      y += item.height + SPACE;
    }
  });
  addRow(bottom, centreTop + centreHeight + air);

  const nodes: MapNode[] = [
    { id: subject.id, name: subject.name, at: centre, look: centreLook },
    ...spots.map(({ other, at, look }) => ({
      id: other.id,
      name: other.name,
      at,
      look,
      detail: other.label,
    })),
  ];
  let hidden = 0;
  const lines = spots.map(({ other, at, look }): MapLine => {
    const gaps = spots.flatMap((near) =>
      near.other === other ? [] : pointBoxes(near.at, near.other.name, near.look),
    );
    if (gaps.some((box) => crossing(centre, at, box))) hidden += 1;
    return {
      to: other.id,
      segments: connect(centre, at, {
        a: pointBoxes(centre, subject.name, centreLook),
        b: pointBoxes(at, other.name, look),
        // A line to a far corner may pass behind the name of somebody nearer.
        gaps,
      }),
    };
  });
  const end = Math.max(
    ...nodes.flatMap((node) => pointBoxes(node.at, node.name, node.look)).map(({ y, h }) => y + h),
  );
  return { width, height: Math.ceil(end) + 8, nodes, lines, hidden, uneven: Math.abs(top.length - half) };
};

/**
 * One person in the middle and the direct relationships around them, each with its words under the name.
 * There are no words on the lines, because there they stood nearer to somebody else.
 */
export const layoutAround = (
  subject: { id: string; name: string },
  others: readonly Neighbour[],
  /** What the window offers. The height counts only when it is wide enough to have a choice. */
  frame: { width: number; height: number },
): MapDrawing => {
  if (frame.width < 560) {
    const width = Math.min(frame.width, 420);
    const shown = others.slice(0, MAX_AROUND);
    const above = Math.min(1, shown.length);
    const below = shown.length > 3 || shown.length === 2 ? 1 : 0;
    return arrange(subject, shown, width, {
      column: Math.round(width * 0.16) * 2,
      air: SPACE + 8,
      above,
      below,
    });
  }
  // A few people in a wide window would stand too far from each other.
  const width = Math.min(frame.width, 460 + others.length * 70);
  const perRow = Math.floor((width - 2 * COLUMN - 16) / 120);
  const options = [64, 40].flatMap((air) =>
    Array.from({ length: perRow }, (_, index) => {
      const above = Math.min(index + 1, Math.ceil(others.length / 2));
      const below = Math.min(index + 1, others.length - above);
      return arrange(subject, others, width, { column: COLUMN, air, above, below });
    }),
  );
  // Everyone in view comes first, then lines that pass nobody, then rows and columns of the same length.
  const cost = ({ height, hidden, uneven }: (typeof options)[number]) =>
    Math.max(0, height - frame.height) + hidden * 60 + uneven * 8;
  return options.reduce((best, option) => (cost(option) < cost(best) ? option : best));
};
