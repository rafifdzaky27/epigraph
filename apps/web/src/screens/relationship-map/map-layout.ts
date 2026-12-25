import type { Id } from '@epigraph/shared';
import {
  along,
  type Box,
  centred,
  connect,
  overlaps,
  type Point,
  type Segment,
  textSize,
} from '../../diagrams/geometry';
import { type PointStyle, pointBoxes } from '../../diagrams/Node';

export interface MapLine {
  from: string;
  to: string;
  segments: Segment[];
  label: { text: string; box: Box } | null;
  /** Belongs to the open person. */
  subject: boolean;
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

/** The words on a line wrap, because a word that is cut off says nothing. */
const labelBox = (at: Point, text: string): Box => {
  const { w, h } = textSize(text, 14, 132, 4);
  return centred(at, w + 10, h + 9);
};

/** How many people fit around one person on a phone. The list below the drawing has everyone. */
export const MAX_AROUND = 10;

const SPACE = 24;

/** From the upper edge of a point to the end of the text under it. */
const heightOf = (name: string, look: PointStyle) => {
  const boxes = pointBoxes({ x: 0, y: look.dot / 2 }, name, look);
  return Math.max(...boxes.map(({ y, h }) => y + h));
};

interface Neighbour {
  id: string;
  name: string;
  label: string;
}

/** One person in the middle and the direct relationships around them, each with its words under the name. */
export const layoutAround = (
  subject: { id: string; name: string },
  others: readonly Neighbour[],
  width: number,
): MapDrawing => {
  const shown = others.slice(0, MAX_AROUND);
  const side = Math.round(width * 0.16);
  const lookOf = (label: string, maxWidth: number): PointStyle => {
    const { w, lines } = textSize(label, 14, maxWidth, 5);
    return { dot: 56, size: 16, maxWidth, side: 'below', extra: lines, extraWidth: w };
  };
  const middleWidth = width - 4 * side - 16;
  const centreLook: PointStyle = { dot: 76, size: 18, maxWidth: middleWidth, side: 'below' };
  const centreHeight = heightOf(subject.name, centreLook);

  const [first, ...rest] = shown;
  const last = rest.length > 2 || rest.length === 1 ? rest.pop() : undefined;
  const half = Math.ceil(rest.length / 2);
  const measure = (other: Neighbour, maxWidth: number) => {
    const look = lookOf(other.label, maxWidth);
    return { other, look, height: heightOf(other.name, look) };
  };
  const columns = [rest.slice(0, half), rest.slice(half)].map((list) =>
    list.map((other) => measure(other, side * 2 - 6)),
  );
  const tall = columns.map((list) => list.reduce((sum, { height }) => sum + height + SPACE, -SPACE));
  const top = first && measure(first, middleWidth);
  const bottom = last && measure(last, middleWidth);

  // 2 px for the ring around a picture.
  const centreTop = Math.max(
    2 + (top ? top.height + SPACE + 8 : 0),
    (Math.max(...tall) - centreHeight) / 2 + 2,
  );
  const middle = centreTop + centreHeight / 2;
  const centre: Point = { x: width / 2, y: centreTop + centreLook.dot / 2 };

  const spots: { other: Neighbour; at: Point; look: PointStyle }[] = [];
  const add = ({ other, look }: ReturnType<typeof measure>, x: number, y: number) =>
    spots.push({ other, look, at: { x, y: y + look.dot / 2 } });
  if (top) add(top, width / 2, 2);
  columns.forEach((list, column) => {
    let y = middle - (tall[column] ?? 0) / 2;
    for (const item of list) {
      add(item, column === 0 ? side : width - side, y);
      y += item.height + SPACE;
    }
  });
  if (bottom) add(bottom, width / 2, centreTop + centreHeight + SPACE + 8);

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
  const lines = spots.map(
    ({ other, at, look }): MapLine => ({
      from: subject.id,
      to: other.id,
      subject: true,
      label: null,
      segments: connect(centre, at, {
        a: pointBoxes(centre, subject.name, centreLook),
        b: pointBoxes(at, other.name, look),
        // A line to a far corner may pass behind the name of somebody nearer.
        gaps: spots.flatMap((near) =>
          near.other === other ? [] : pointBoxes(near.at, near.other.name, near.look),
        ),
      }),
    }),
  );
  const end = Math.max(
    ...nodes.flatMap((node) => pointBoxes(node.at, node.name, node.look)).map(({ y, h }) => y + h),
  );
  return { width, height: Math.ceil(end) + 8, nodes, lines };
};

const NAME: PointStyle = { dot: 48, size: 16, maxWidth: 120, side: 'below' };
export const SUBJECT: PointStyle = { dot: 64, size: 20, maxWidth: 150, side: 'below' };

/** Box around a point and its name, with room for the largest look, so that a new choice moves nothing. */
const outline = (at: Point, name: string): Box => {
  const { w, h } = textSize(name, SUBJECT.size, SUBJECT.maxWidth);
  const width = Math.max(w + 12, SUBJECT.dot + 8);
  return { x: at.x - width / 2, y: at.y - SUBJECT.dot / 2 - 4, w: width, h: SUBJECT.dot + h + 16 };
};

interface Link {
  from: Id;
  to: Id;
  label: string;
}

/** A shorter piece of a line looks like a mistake beside a name. */
const isVisible = ([a, b]: Segment): boolean => Math.hypot(b.x - a.x, b.y - a.y) >= 10;

/** From the middle outwards. */
const LABEL_SHARES = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75];

/** The box is higher than its letters, to leave space for the line. Only the letters must not touch. */
const letters = (box: Box): Box => ({ ...box, y: box.y + 5, h: box.h - 10 });

/** Gives each link a free place for its word, in the given order, or none. */
const placeLabels = <T extends Link>(
  links: readonly T[],
  at: (id: Id) => Point,
  names: readonly Box[],
): (T & { box: Box | undefined })[] => {
  const taken = [...names];
  return links.map((link) => {
    const box = LABEL_SHARES.map((share) =>
      labelBox(along(at(link.from), at(link.to), share), link.label),
    ).find((option) => !taken.some((other) => overlaps(letters(option), other)));
    if (box) taken.push(letters(box));
    return { ...link, box };
  });
};

/** Names are wide, so the map is stretched sideways. Smallest first. */
const STRETCHES = [
  [1.5, 0.85],
  [1.3, 1],
  [1.5, 1],
  [1.7, 1],
  [1.5, 1.15],
  [1.7, 1.3],
] as const;

const extent = (boxes: readonly Box[]) => {
  const PAD = 16;
  const left = Math.min(...boxes.map(({ x }) => x)) - PAD;
  const top = Math.min(...boxes.map(({ y }) => y)) - PAD;
  return {
    left,
    top,
    width: Math.ceil(Math.max(...boxes.map(({ x, w }) => x + w)) - left + PAD),
    height: Math.ceil(Math.max(...boxes.map(({ y, h }) => y + h)) - top + PAD),
  };
};

/** Moves names apart that touch. */
const separate = (points: readonly Point[], names: readonly string[]): Point[] => {
  const moved = points.map((point) => ({ ...point }));
  const sizes = names.map((name) => outline({ x: 0, y: 0 }, name));
  const boxOf = (at: Point, index: number): Box => {
    const { x, y, w, h } = sizes[index] ?? { x: 0, y: 0, w: 0, h: 0 };
    return { x: at.x + x, y: at.y + y, w, h };
  };
  for (let round = 0; round < 200; round += 1) {
    let touched = false;
    moved.forEach((a, i) => {
      moved.forEach((b, j) => {
        if (j <= i) return;
        const first = boxOf(a, i);
        const second = boxOf(b, j);
        if (!overlaps(first, second)) return;
        touched = true;
        const x = Math.min(first.x + first.w, second.x + second.w) - Math.max(first.x, second.x) + 2;
        const y = Math.min(first.y + first.h, second.y + second.h) - Math.max(first.y, second.y) + 2;
        const sideways = x < y;
        const shift = (sideways ? x : y) / 2;
        const sign = (sideways ? a.x <= b.x : a.y <= b.y) ? 1 : -1;
        a[sideways ? 'x' : 'y'] -= shift * sign;
        b[sideways ? 'x' : 'y'] += shift * sign;
      });
    });
    if (!touched) break;
  }
  return moved;
};

/**
 * Finds places for people so that related ones stand near each other. The same people always get the same
 * places: there is no chance in it, and who is open makes no difference.
 */
export const placePeople = (
  people: readonly { id: Id; name: string }[],
  links: readonly Link[],
): Map<Id, Point> => {
  const sorted = [...people].sort((a, b) => a.id.localeCompare(b.id));
  const index = new Map(sorted.map(({ id }, at) => [id, at]));
  const edges = links.flatMap(({ from, to }) => {
    const a = index.get(from);
    const b = index.get(to);
    return a === undefined || b === undefined || a === b ? [] : [[a, b] as const];
  });
  const IDEAL = 180;
  const points = sorted.map((_, at): Point => {
    // Golden angle: evenly spread without any two people in one line.
    const angle = at * 2.39996;
    const radius = 70 * Math.sqrt(at + 0.5);
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const ROUNDS = 400;
  for (let round = 0; round < ROUNDS; round += 1) {
    const moves = points.map((): Point => ({ x: 0, y: 0 }));
    const push = (at: number, x: number, y: number) => {
      const move = moves[at];
      if (!move) return;
      move.x += x;
      move.y += y;
    };
    points.forEach((a, i) => {
      points.forEach((b, j) => {
        if (j <= i) return;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const force = IDEAL ** 2 / distance ** 2;
        push(i, dx * force, dy * force);
        push(j, -dx * force, -dy * force);
      });
      // Keeps everyone near the middle.
      push(i, -a.x * 0.06, -a.y * 0.06);
    });
    for (const [i, j] of edges) {
      const a = points[i];
      const b = points[j];
      if (!a || !b) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const pull = Math.hypot(dx, dy) / IDEAL;
      push(i, -dx * pull, -dy * pull);
      push(j, dx * pull, dy * pull);
      // Nobody should stand on a line between two others.
      points.forEach((c, k) => {
        if (k === i || k === j) return;
        const length = Math.max(1, dx * dx + dy * dy);
        const share = ((c.x - b.x) * dx + (c.y - b.y) * dy) / length;
        if (share <= 0 || share >= 1) return;
        const near = { x: b.x + dx * share, y: b.y + dy * share };
        let away = { x: c.x - near.x, y: c.y - near.y };
        let distance = Math.hypot(away.x, away.y);
        if (distance >= 60) return;
        if (distance < 1) {
          away = { x: -dy / Math.sqrt(length), y: dx / Math.sqrt(length) };
          distance = 1;
        }
        const force = (60 - distance) / distance;
        push(k, away.x * force, away.y * force);
      });
    }
    const limit = 30 * (1 - round / ROUNDS) + 0.5;
    points.forEach((point, at) => {
      const move = moves[at] ?? { x: 0, y: 0 };
      const size = Math.max(1, Math.hypot(move.x, move.y));
      const step = Math.min(size, limit) / size;
      point.x += move.x * step;
      point.y += move.y * step;
    });
  }
  // Any turn of the result is as good as another. The best one fits a wide window and has room for the word on
  // every line. When no turn has, the map grows.
  const cost = (list: readonly Point[]) => {
    const at = (id: Id) => list[index.get(id) ?? -1] ?? { x: 0, y: 0 };
    const { width, height } = extent(sorted.map(({ id, name }) => outline(at(id), name)));
    const around = new Map(sorted.map(({ id, name }) => [id, pointBoxes(at(id), name, SUBJECT)]));
    const unclear = placeLabels(links, at, [...around.values()].flat()).filter(
      ({ from, to, box }) =>
        !box ||
        !connect(at(from), at(to), {
          a: around.get(from) ?? [],
          b: around.get(to) ?? [],
          gaps: [box],
        }).some(isVisible),
    );
    return Math.max(1, width / 760, height / 570) + unclear.length * 0.25;
  };
  const options = STRETCHES.flatMap(([across, down]) =>
    Array.from({ length: 24 }, (_, step) => {
      const angle = (step / 24) * Math.PI;
      const turned = points.map(({ x, y }) => ({
        x: (x * Math.cos(angle) - y * Math.sin(angle)) * across,
        y: (x * Math.sin(angle) + y * Math.cos(angle)) * down,
      }));
      const list = separate(
        turned,
        sorted.map(({ name }) => name),
      );
      return { list, cost: cost(list) };
    }),
  );
  const best = options.reduce((a, b) => (b.cost < a.cost - 0.001 ? b : a)).list;
  return new Map(sorted.map(({ id }, at) => [id, best[at] ?? { x: 0, y: 0 }]));
};

/** Everyone around a person, with the relationships between the others in the background. */
export const layoutWhole = (
  subjectId: Id,
  people: readonly { id: Id; name: string }[],
  /** One entry for each pair. */
  links: readonly Link[],
): MapDrawing => {
  const places = placePeople(people, links);
  const place = (id: Id) => places.get(id) ?? { x: 0, y: 0 };
  const outlines = people.map(({ id, name }) => outline(place(id), name));
  const { left, top, width, height } = extent(outlines);

  const nodes = people.map(({ id, name }): MapNode => {
    const at = place(id);
    return { id, name, at: { x: at.x - left, y: at.y - top }, look: id === subjectId ? SUBJECT : NAME };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const taken = nodes.flatMap((node) => pointBoxes(node.at, node.name, node.look));
  // The lines of the open person choose the place of their label first.
  const sorted = [...links].sort((a, b) => {
    const own = ({ from, to }: { from: Id; to: Id }) => Number(from === subjectId || to === subjectId);
    return own(b) - own(a);
  });
  // Without a free place the word is left out. It is in the list of either person.
  const labelled = placeLabels(sorted, (id) => byId.get(id)?.at ?? { x: 0, y: 0 }, taken);
  const lines = labelled.flatMap(({ from, to, label, box }): MapLine[] => {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) return [];
    const others = nodes.filter((node) => node !== a && node !== b);
    return [
      {
        from,
        to,
        subject: from === subjectId || to === subjectId,
        label: box ? { text: label, box } : null,
        segments: connect(a.at, b.at, {
          a: pointBoxes(a.at, a.name, a.look),
          b: pointBoxes(b.at, b.name, b.look),
          gaps: [
            ...labelled.flatMap((other) => other.box ?? []),
            ...others.flatMap((node) => pointBoxes(node.at, node.name, node.look)),
          ],
        }).filter(isVisible),
      },
    ];
  });
  // Quiet lines first, so that the lines of the open person lie on top.
  return { width, height, nodes, lines: lines.reverse() };
};
