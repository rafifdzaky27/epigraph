import type { FamilyTreeDiagram, PlacesDiagram } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { layoutFamily } from './family-layout';
import { connect, crossing, overlaps, textSize } from './geometry';
import { layoutPlaces } from './places-layout';

const person = (id: string, label = id) => ({ id, label, cardId: null, note: null });
type Link = FamilyTreeDiagram['links'][number];
const link = (kind: Link['kind'], from: string, to: string, label: string | null = null): Link => ({
  kind,
  from,
  to,
  label,
});

const expectApart = (boxes: ReturnType<typeof layoutFamily>['boxes']) => {
  const list = [...boxes.values()];
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
  });
};

describe('connect', () => {
  it('leaves the ends and the label free', () => {
    const parts = connect(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      {
        a: [{ x: -10, y: -10, w: 20, h: 20 }],
        b: [{ x: 90, y: -10, w: 20, h: 20 }],
        gaps: [{ x: 40, y: -5, w: 20, h: 10 }],
      },
    );
    expect(parts.map(([from, to]) => [from.x, to.x])).toEqual([
      [10, 40],
      [60, 90],
    ]);
  });

  it('draws nothing between names that touch', () => {
    const box = { x: -60, y: -10, w: 120, h: 20 };
    expect(connect({ x: 0, y: 0 }, { x: 50, y: 0 }, { a: [box], b: [] })).toEqual([]);
  });
});

it('counts the lines of a wrapped name', () => {
  expect(textSize('Odile Venn', 16, 200).lines).toBe(1);
  expect(textSize('Odile Venn', 16, 60).lines).toBe(2);
  expect(textSize('Oooooooooooooooooooooooooooooooo', 16, 60).lines).toBe(2);
});

describe('layoutFamily', () => {
  it('puts generations in rows and partners side by side', () => {
    const { boxes } = layoutFamily(
      ['kid', 'mother', 'father', 'gran', 'kid2'].map((id) => person(id)),
      [
        link('parent', 'mother', 'kid'),
        link('parent', 'father', 'kid'),
        link('parent', 'mother', 'kid2'),
        link('parent', 'father', 'kid2'),
        link('spouse', 'father', 'mother'),
        link('parent', 'gran', 'father'),
      ],
    );
    const y = (id: string) => boxes.get(id)?.y ?? Number.NaN;
    expect(y('gran')).toBeLessThan(y('father'));
    expect(y('father')).toBe(y('mother'));
    expect(y('mother')).toBeLessThan(y('kid'));
    expect(y('kid')).toBe(y('kid2'));
    expectApart(boxes);
  });

  it('never lets names touch in a large family with several partners and separate groups', () => {
    const people = Array.from({ length: 40 }, (_, n) => person(`p${n}`, `Person number ${n}`));
    const links = people.slice(1, 36).map(({ id }, n) => link('parent', `p${Math.floor(n / 3)}`, id));
    links.push(link('spouse', 'p1', 'p36'), link('spouse', 'p1', 'p37'), link('sibling', 'p38', 'p39'));
    const { boxes, width } = layoutFamily(people, links);
    expect(boxes.size).toBe(40);
    expectApart(boxes);
    for (const box of boxes.values()) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(width);
    }
  });

  it('survives statements that contradict each other', () => {
    const { boxes, lines } = layoutFamily(
      ['a', 'b', 'c'].map((id) => person(id)),
      [
        link('parent', 'a', 'b'),
        link('parent', 'b', 'c'),
        link('parent', 'c', 'a'),
        link('spouse', 'a', 'c'),
      ],
    );
    expect(boxes.size).toBe(3);
    expect(lines.flat().every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('writes only what the lines do not say', () => {
    const people = ['a', 'b', 'c'].map((id) => person(id));
    const words = (...links: Link[]) => layoutFamily(people, links).labels.map(({ text }) => text);
    expect(
      words(link('sibling', 'a', 'b', 'older brother of'), link('spouse', 'b', 'c', 'widow of')),
    ).toEqual([]);
    expect(words(link('sibling', 'a', 'b', 'half brother of'))).toEqual(['Half brother']);
    expect(words(link('parent', 'a', 'b', 'mother'), link('parent', 'a', 'c', 'foster mother of'))).toEqual([
      'Foster mother',
    ]);
  });

  it('never prints a word over a name, a line or another word', () => {
    const people = ['a', 'b', 'c', 'd', 'e'].map((id) => person(id));
    const { labels, boxes, lines } = layoutFamily(people, [
      link('sibling', 'a', 'b', 'sworn brother of'),
      link('sibling', 'a', 'c', 'adopted brother of'),
      link('sibling', 'b', 'c', 'half brother of'),
      link('parent', 'a', 'd', 'foster father of'),
      link('parent', 'a', 'e', 'foster father of'),
    ]);
    expect(labels.length).toBeGreaterThan(0);
    labels.forEach(({ box }, index) => {
      const others = [...boxes.values(), ...labels.slice(index + 1).map((other) => other.box)];
      expect(others.some((other) => overlaps(box, other))).toBe(false);
      expect(lines.some(([a, b]) => crossing(a, b, box))).toBe(false);
    });
  });
});

describe('layoutPlaces', () => {
  const places = (...ids: string[]) => ids.map((id) => ({ id, label: id, cardId: null }));
  type PlaceLink = PlacesDiagram['links'][number];
  const from = (a: string, direction: PlaceLink['direction'], b: string): PlaceLink => ({
    from: a,
    to: b,
    direction,
    distance: null,
  });

  it('keeps every stated direction', () => {
    const { cells, words } = layoutPlaces({
      places: places('quay', 'rock', 'mill', 'farm'),
      links: [from('rock', 'north', 'quay'), from('mill', 'north', 'quay'), from('farm', 'east', 'quay')],
    });
    const at = (id: string) => cells.get(id) ?? { x: Number.NaN, y: Number.NaN };
    expect(at('rock').y).toBeLessThan(at('quay').y);
    expect(at('mill').y).toBeLessThan(at('quay').y);
    expect(at('farm').x).toBeGreaterThan(at('quay').x);
    expect(at('farm').y).toBe(at('quay').y);
    expect(words).toEqual([null, null, null]);
    expect(new Set([...cells.values()].map(({ x, y }) => `${x},${y}`)).size).toBe(4);
  });

  it('never draws "below" as south, and says it in words', () => {
    const { cells, words } = layoutPlaces({
      places: places('quay', 'rock', 'stair'),
      links: [from('rock', 'north', 'quay'), from('stair', 'below', 'rock')],
    });
    expect(words).toEqual([null, 'below']);
    expect(cells.get('stair')?.y).toBe(cells.get('rock')?.y);
  });

  it('says a direction in words when the drawing cannot follow it', () => {
    const { words } = layoutPlaces({
      places: places('a', 'b'),
      links: [from('a', 'north', 'b'), from('a', 'south', 'b')],
    });
    expect(words).toEqual([null, 'south']);
  });
});
