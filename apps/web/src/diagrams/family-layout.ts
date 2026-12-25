import type { FamilyTreeDiagram } from '@epigraph/shared';
import { type Box, crossing, overlaps, type Point, type Segment, textSize, textWidth } from './geometry';
import { bareRole, isPlainRole } from './roles';

export type FamilyPerson = FamilyTreeDiagram['people'][number];
export type FamilyLink = FamilyTreeDiagram['links'][number];

export interface FamilyLayout {
  width: number;
  height: number;
  boxes: Map<string, Box>;
  lines: Segment[];
  labels: { box: Box; text: string }[];
  /** The smallest letters of this drawing, in pixels. */
  smallest: number;
}

const GAP = 14;
const FAMILY_GAP = 30;
const ROW_GAP = 65;
const MAX_TEXT = 96;

const NAME_SIZE = 16;
const LABEL_SIZE = 14;
const NOTE_SIZE = 12.5;
/** The round picture above a name. */
export const FACE = 44;

const boxSize = ({ label, note }: FamilyPerson) => {
  const name = textSize(label, NAME_SIZE, MAX_TEXT);
  const extra = note ? textSize(note, NOTE_SIZE, MAX_TEXT) : null;
  return {
    w: Math.max(72, Math.ceil(Math.max(name.w, extra?.w ?? 0)) + 16),
    h: FACE + name.h + 16 + (extra?.h ?? 0),
  };
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** People who are joined by any link, and how many generations below the first one each of them stands. */
const families = (people: readonly FamilyPerson[], links: readonly FamilyLink[]): Map<string, number>[] => {
  const steps = new Map<string, [string, number][]>(people.map(({ id }) => [id, []]));
  for (const { kind, from, to } of links) {
    const down = kind === 'parent' ? 1 : 0;
    steps.get(from)?.push([to, down]);
    steps.get(to)?.push([from, -down]);
  }
  const done = new Set<string>();
  return people.flatMap(({ id }) => {
    if (done.has(id)) return [];
    done.add(id);
    const level = new Map([[id, 0]]);
    for (const [person, own] of level) {
      for (const [other, step] of steps.get(person) ?? []) {
        if (done.has(other)) continue;
        done.add(other);
        level.set(other, own + step);
      }
    }
    const top = Math.min(...level.values());
    return [new Map([...level].map(([person, value]) => [person, value - top]))];
  });
};

interface Unit {
  members: string[];
  /** Middle of each member, counted from the left edge of the unit. */
  offsets: number[];
  w: number;
  x: number;
}

/** Puts units side by side as close as possible to where they want to be, without changing their order. */
const settle = (row: Unit[], wanted: ReadonlyMap<Unit, number>) => {
  const fromLeft: number[] = [];
  row.forEach((unit, index) => {
    const before = row[index - 1];
    const edge = before ? (fromLeft[index - 1] ?? 0) + before.w + GAP : Number.NEGATIVE_INFINITY;
    fromLeft.push(Math.max(wanted.get(unit) ?? unit.x, edge));
  });
  let edge = Number.POSITIVE_INFINITY;
  for (let index = row.length - 1; index >= 0; index -= 1) {
    const unit = row[index];
    if (!unit) continue;
    const right = Math.min(wanted.get(unit) ?? unit.x, edge - unit.w);
    unit.x = ((fromLeft[index] ?? right) + right) / 2;
    edge = right - GAP;
  }
};

/**
 * Generations in rows, partners side by side, children below the middle of their parents. Links that would
 * run upwards because the statements contradict each other are left out. The text below the drawing has all.
 */
export const layoutFamily = (people: readonly FamilyPerson[], links: readonly FamilyLink[]): FamilyLayout => {
  const sizes = new Map(people.map((person) => [person.id, boxSize(person)]));
  const known = links
    .filter(({ from, to }) => from !== to && sizes.has(from) && sizes.has(to))
    .map((link) => ({
      ...link,
      label: link.label && !isPlainRole(link.label) ? capital(bareRole(link.label)) : null,
    }));
  const size = (id: string) => sizes.get(id) ?? { w: 72, h: FACE };
  const groups = families(people, known);
  const level = new Map(groups.flatMap((group) => [...group]));
  const levelOf = (id: string) => level.get(id) ?? 0;

  const parents = new Map<string, FamilyLink[]>();
  for (const link of known) {
    if (link.kind !== 'parent' || levelOf(link.from) >= levelOf(link.to)) continue;
    const list = parents.get(link.to) ?? [];
    if (!list.some(({ from }) => from === link.from)) parents.set(link.to, [...list, link]);
  }
  const parentIds = (id: string) => (parents.get(id) ?? []).map(({ from }) => from).sort();
  const siblings = known.filter(
    ({ kind, from, to }) =>
      kind === 'sibling' && !parentIds(from).some((parent) => parentIds(to).includes(parent)),
  );
  const couples = known.filter(({ kind, from, to }) => kind === 'spouse' && levelOf(from) === levelOf(to));
  const coupleOf = (a: string, b: string) =>
    couples.find(({ from, to }) => (from === a && to === b) || (from === b && to === a));

  const rowHeights: number[] = [];
  for (const { id } of people) {
    rowHeights[levelOf(id)] = Math.max(rowHeights[levelOf(id)] ?? 0, size(id).h);
  }
  const topSpace = siblings.some(({ from, to }) => levelOf(from) === 0 && levelOf(to) === 0) ? 36 : 2;
  const rowTops = rowHeights.map(
    (_, index) => topSpace + rowHeights.slice(0, index).reduce((sum, height) => sum + height + ROW_GAP, 0),
  );

  const middle = new Map<string, number>();
  let left = 0;
  for (const group of groups) {
    const rows: Unit[][] = [];
    const placed = new Set<string>();
    const partners = (id: string) =>
      couples.flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : []));
    const order = [...group.keys()].sort((a, b) => partners(a).length - partners(b).length || 0);
    // Someone with one partner starts the chain, so that a person with two partners stands between them.
    const starts = [
      ...order.filter((id) => partners(id).length === 1),
      ...[...group.keys()].filter((id) => partners(id).length !== 1),
    ];
    for (const start of starts) {
      if (placed.has(start)) continue;
      const members: string[] = [];
      const walk = (id: string) => {
        if (placed.has(id)) return;
        placed.add(id);
        members.push(id);
        partners(id).forEach(walk);
      };
      walk(start);
      let w = 0;
      const offsets = members.map((id, index) => {
        const before = members[index - 1];
        if (before) w += Math.max(24, textWidth(coupleOf(before, id)?.label ?? '', LABEL_SIZE) + 10);
        const centre = w + size(id).w / 2;
        w += size(id).w;
        return centre;
      });
      const row = rows[levelOf(start)] ?? [];
      rows[levelOf(start)] = row;
      row.push({ members, offsets, w, x: 0 });
    }

    const update = (unit: Unit) =>
      unit.members.forEach((id, index) => {
        middle.set(id, unit.x + (unit.offsets[index] ?? 0));
      });
    for (const row of rows) {
      let x = 0;
      for (const unit of row ?? []) {
        unit.x = x;
        x += unit.w + GAP;
        update(unit);
      }
    }
    const pulls = (id: string): string[][] => [
      parentIds(id),
      [...parents].filter(([, own]) => own.some(({ from }) => from === id)).map(([child]) => child),
      siblings.flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : [])),
    ];
    const ROUNDS = 40;
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const row of round % 2 === 0 ? rows : [...rows].reverse()) {
        const wanted = new Map<Unit, number>();
        for (const unit of row) {
          const wishes = unit.members.flatMap((id, index) =>
            pulls(id)
              .filter((others) => others.length > 0)
              .map((others) => {
                const places = others.map((other) => middle.get(other) ?? 0);
                return places.reduce((sum, x) => sum + x, 0) / places.length - (unit.offsets[index] ?? 0);
              }),
          );
          wanted.set(
            unit,
            wishes.length > 0 ? wishes.reduce((sum, x) => sum + x, 0) / wishes.length : unit.x,
          );
        }
        if (round < ROUNDS / 2) {
          row.sort((a, b) => (wanted.get(a) ?? 0) + a.w / 2 - ((wanted.get(b) ?? 0) + b.w / 2));
        }
        settle(row, wanted);
        row.forEach(update);
      }
    }
    const units = rows.flat();
    const shift = left - Math.min(...units.map(({ x }) => x));
    for (const id of group.keys()) middle.set(id, (middle.get(id) ?? 0) + shift);
    left = Math.max(...units.map(({ x, w }) => x + w)) + shift + FAMILY_GAP;
  }

  const boxes = new Map(
    people.map(({ id }): [string, Box] => {
      const { w, h } = size(id);
      return [id, { x: (middle.get(id) ?? 0) - w / 2, y: rowTops[levelOf(id)] ?? 0, w, h }];
    }),
  );
  const box = (id: string): Box => boxes.get(id) ?? { x: 0, y: 0, w: 0, h: 0 };
  const midX = (id: string) => middle.get(id) ?? 0;
  const lines: Segment[] = [];
  const labels: FamilyLayout['labels'] = [];
  const line = (...points: Point[]) => {
    points.slice(1).forEach((point, index) => {
      const before = points[index];
      if (before) lines.push([before, point]);
    });
  };
  const wishes: { text: string; places: Box[] }[] = [];
  /** Places are middles of the text, the best one first. */
  const label = (text: string, places: readonly Point[]) => {
    const w = textWidth(text, LABEL_SIZE) + 4;
    wishes.push({ text, places: places.map(({ x, y }) => ({ x: x - w / 2, y, w, h: 18 })) });
  };
  /** Nobody stands between two partners. */
  const adjacent = (a: string, b: string) =>
    people.every(
      ({ id }) =>
        id === a ||
        id === b ||
        levelOf(id) !== levelOf(a) ||
        midX(id) < Math.min(midX(a), midX(b)) ||
        midX(id) > Math.max(midX(a), midX(b)),
    );
  const between = (a: number, b: number, y: number) =>
    [0.5, 0.25, 0.75].map((share) => ({ x: a + (b - a) * share, y }));
  const lineY = (a: string, b: string) => box(a).y + Math.min(box(a).h, box(b).h) / 2;

  for (const { from, to, label: word } of couples) {
    const [a, b] = midX(from) < midX(to) ? [from, to] : [to, from];
    if (adjacent(a, b)) {
      const y = lineY(a, b);
      line({ x: box(a).x + box(a).w, y }, { x: box(b).x, y });
      if (word) label(word, [{ x: (box(a).x + box(a).w + box(b).x) / 2, y: y - 21 }]);
    } else {
      const y = Math.max(box(a).y + box(a).h, box(b).y + box(b).h) + 10;
      line(
        { x: midX(a), y: box(a).y + box(a).h },
        { x: midX(a), y },
        { x: midX(b), y },
        { x: midX(b), y: box(b).y + box(b).h },
      );
      if (word) label(word, between(midX(a), midX(b), y + 2));
    }
  }

  const households = new Map<string, string[]>();
  for (const child of parents.keys()) {
    const key = `${levelOf(child)}|${parentIds(child).join('|')}`;
    households.set(key, [...(households.get(key) ?? []), child]);
  }
  const usedRows = new Map<number, number>();
  for (const children of households.values()) {
    const first = children[0];
    if (first === undefined) continue;
    const own = parentIds(first);
    const row = levelOf(first);
    const turn = usedRows.get(row) ?? 0;
    usedRows.set(row, turn + 1);
    // Every household has its own height, so that lines of two families never look joined.
    const y = (rowTops[row] ?? 0) - 24 - (turn % 3) * 9;
    const [a, b] = own;
    const together = own.length === 2 && a && b && coupleOf(a, b) && adjacent(a, b);
    const starts: Point[] = together
      ? [
          {
            x: (Math.min(box(a).x + box(a).w, box(b).x + box(b).w) + Math.max(box(a).x, box(b).x)) / 2,
            y: lineY(a, b),
          },
        ]
      : own.map((id) => ({ x: midX(id), y: box(id).y + box(id).h }));
    // A small step to the side looks like a mistake.
    const [start, only] = [starts[0], children.length === 1 ? midX(first) : Number.NaN];
    if (start && starts.length === 1 && Math.abs(start.x - only) < 12) start.x = only;
    const xs = [...starts.map(({ x }) => x), ...children.map(midX)];
    line({ x: Math.min(...xs), y }, { x: Math.max(...xs), y });
    for (const start of starts) line(start, { x: start.x, y });
    for (const child of children) {
      line({ x: midX(child), y }, { x: midX(child), y: box(child).y });
      const words = [...new Set((parents.get(child) ?? []).flatMap(({ label: word }) => word ?? []))].join(
        ', ',
      );
      if (words) {
        const aside = textWidth(words, LABEL_SIZE) / 2 + 8;
        const at = box(child).y - 20;
        label(words, [
          { x: midX(child) + aside, y: at },
          { x: midX(child) - aside, y: at },
        ]);
      }
    }
  }

  for (const { from, to, label: word } of siblings) {
    const y = Math.min(box(from).y, box(to).y) - 12;
    line(
      { x: midX(from), y: box(from).y },
      { x: midX(from), y },
      { x: midX(to), y },
      { x: midX(to), y: box(to).y },
    );
    if (word) label(word, between(midX(from), midX(to), y - 21));
  }

  // A word without a free place is left out. The text beside the drawing has it.
  for (const { text, places } of wishes) {
    const free = places.find(
      (place) =>
        ![...boxes.values(), ...labels.map((entry) => entry.box)].some((other) => overlaps(place, other)) &&
        !lines.some(([a, b]) => crossing(a, b, place)),
    );
    if (free) labels.push({ text, box: free });
  }

  const all = [...boxes.values(), ...labels.map((entry) => entry.box)];
  const minX = Math.min(0, ...all.map(({ x }) => x));
  const move = <T extends Point>(point: T): T => ({ ...point, x: point.x - minX + 1 });
  return {
    width: Math.ceil(Math.max(...all.map(({ x, w }) => x + w)) - minX + 2),
    height: Math.max(...[...boxes.values()].map(({ y, h }) => y + h)) + 14,
    boxes: new Map([...boxes].map(([id, value]) => [id, move(value)])),
    lines: lines.map(([a, b]) => [move(a), move(b)]),
    labels: labels.map((entry) => ({ ...entry, box: move(entry.box) })),
    smallest: people.some(({ note }) => note) ? NOTE_SIZE : labels.length > 0 ? LABEL_SIZE : NAME_SIZE,
  };
};
