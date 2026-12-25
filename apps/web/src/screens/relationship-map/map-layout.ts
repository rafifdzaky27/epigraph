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
  textWidth,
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

const labelBox = (at: Point, text: string, max = 150): Box =>
  centred(at, Math.min(max, textWidth(text, 14) + 10), 26);

/** How many people fit around one person on a phone. The list below the drawing has everyone. */
export const MAX_AROUND = 10;

const ROW = 88;

/**
 * One person in the middle and the direct relationships around them. Up to four people have the relationship
 * on their line. With more there is no room for that, and it stands under the name instead.
 */
export const layoutAround = (
  subject: { id: string; name: string },
  others: readonly { id: string; name: string; label: string }[],
  width: number,
): MapDrawing => {
  const shown = others.slice(0, MAX_AROUND);
  const few = shown.length <= 4;
  const x = (drawn: number) => (drawn / 350) * width;
  const side = x(50);
  const spots: { at: Point; look: PointStyle; share: number }[] = [];
  const below: PointStyle = { dot: 18, size: 16, maxWidth: Math.min(116, side * 2 - 2), side: 'below' };
  const right: PointStyle = { ...below, maxWidth: x(150), side: 'right' };
  let centre: Point = { x: width / 2, y: 165 };
  let centreLook: PointStyle = { dot: 26, size: 20, maxWidth: width / 2 - 24, side: 'right' };

  if (few) {
    const top = { at: { x: x(175), y: 24 }, look: right, share: 0.5 };
    const left = { at: { x: side, y: 262 }, look: below, share: 0.5 };
    const bottomRight = { at: { x: x(290), y: 318 }, look: below, share: 0.5 };
    const bottom = { at: { x: x(145), y: 345 }, look: below, share: 0.62 };
    spots.push(
      ...([[top], [top, bottomRight], [top, left, bottomRight], [top, left, bottomRight, bottom]][
        shown.length - 1
      ] ?? []),
    );
  } else {
    const look: PointStyle = { ...below, extra: 1 };
    const middle: PointStyle = { ...look, maxWidth: Math.max(80, width - 4 * side - 16) };
    centreLook = { dot: 26, size: 20, maxWidth: middle.maxWidth, side: 'below' };
    const rest = shown.length - 2;
    const leftCount = Math.ceil(rest / 2);
    const reach = ((leftCount - 1) * ROW) / 2;
    centre = { x: width / 2, y: Math.max(170, reach + 24) };
    const column = (count: number, at: number) =>
      Array.from({ length: count }, (_, index) => ({
        at: { x: at, y: centre.y + (index - (count - 1) / 2) * ROW },
        look,
        share: 0.5,
      }));
    spots.push(
      { at: { x: width / 2, y: 24 }, look: middle, share: 0.5 },
      ...column(leftCount, side),
      ...column(rest - leftCount, width - side),
      { at: { x: width / 2, y: Math.max(centre.y + 140, centre.y + reach) }, look: middle, share: 0.5 },
    );
  }

  const nodes: MapNode[] = [{ id: subject.id, name: subject.name, at: centre, look: centreLook }];
  const lines: MapLine[] = [];
  shown.forEach((other, index) => {
    const spot = spots[index];
    if (!spot) return;
    nodes.push({
      id: other.id,
      name: other.name,
      at: spot.at,
      look: spot.look,
      ...(!few && { detail: other.label }),
    });
    const box = few ? labelBox(along(centre, spot.at, spot.share), other.label) : undefined;
    lines.push({
      from: subject.id,
      to: other.id,
      subject: true,
      label: box ? { text: other.label, box } : null,
      segments: connect(centre, spot.at, {
        a: pointBoxes(centre, subject.name, centreLook),
        b: pointBoxes(spot.at, other.name, spot.look),
        gaps: [
          ...(box ? [box] : []),
          // A line to a far corner may pass behind the name of somebody nearer.
          ...shown.flatMap((near, at) => {
            const place = spots[at];
            return place && at !== index ? pointBoxes(place.at, near.name, place.look) : [];
          }),
        ],
      }),
    });
  });
  const bottom = Math.max(
    ...nodes.flatMap((node) => pointBoxes(node.at, node.name, node.look)).map(({ y, h }) => y + h),
  );
  return { width, height: Math.ceil(bottom) + 8, nodes, lines };
};

const NAME: PointStyle = { dot: 18, size: 16, maxWidth: 120, side: 'below' };
export const SUBJECT: PointStyle = { dot: 26, size: 20, maxWidth: 150, side: 'below' };

/** Box around a point and its name, with room for the largest look, so that a new choice moves nothing. */
const outline = (at: Point, name: string): Box => {
  const { w, h } = textSize(name, SUBJECT.size, SUBJECT.maxWidth);
  return { x: at.x - w / 2 - 6, y: at.y - 20, w: w + 12, h: h + 40 };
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
  const IDEAL = 150;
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
