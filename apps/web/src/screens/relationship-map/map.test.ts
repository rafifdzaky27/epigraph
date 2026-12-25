import { type Card, newId, type Relationship } from '@epigraph/shared';
import { allOrds, fixtureCardId, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it } from 'vitest';
import { overlaps, textSize } from '../../diagrams/geometry';
import { pointBoxes } from '../../diagrams/Node';
import { layoutAround, layoutWhole, type MapDrawing, placePeople } from './map-layout';
import { familyOf, MAX_ON_MAP, neighbourhood, relationsOf } from './relations';
import { fit, keepInside, overflows, zoomAt } from './view';

const synced = tinyNovelRows({ read: allOrds() });
const cards = new Map(synced.flatMap((row) => (row.type === 'card' ? [[row.id, row.data as Card]] : [])));
const rows = synced.flatMap((row) => (row.type === 'relationship' ? [row.data as Relationship] : []));
const card = (name: string): Card => {
  const found = cards.get(fixtureCardId(name));
  if (!found) throw new Error(name);
  return found;
};
const template = rows[0] as Relationship;
const relate = (
  from: string,
  to: string,
  type: Relationship['type'] = 'ally',
  label = 'ally',
): Relationship => ({ ...template, id: newId(), fromCardId: from, toCardId: to, type, label });

describe('relationsOf', () => {
  const labels = (subject: string, list = rows) =>
    Object.fromEntries(relationsOf(card(subject), cards, list).map((r) => [r.other.name, r.labels]));

  it('describes the other person, never the open one', () => {
    expect(labels('Tessa Venn')).toMatchObject({ 'Isolde Venn': ['Mother'], 'Pim Venn': ['Brother'] });
    expect(labels('Isolde Venn')).toMatchObject({ 'Tessa Venn': ['Child'] });
    expect(labels('Tessa Venn')['Odile Venn']).toEqual(['Grandmother']);
    expect(labels('Odile Venn')['Tessa Venn']).toEqual(['Odile Venn: grandmother']);
  });

  it('prefers the word of the book and lists a person once', () => {
    const [a, b] = [fixtureCardId('Marten Venn'), fixtureCardId('Isolde Venn')];
    const list = [
      relate(a, b, 'spouse', 'husband'),
      relate(b, a, 'spouse', 'wife'),
      relate(b, a, 'enemy', 'rival'),
    ];
    expect(labels('Marten Venn', list)).toEqual({ 'Isolde Venn': ['Wife', 'Rival'] });
  });
});

it('builds the family and puts other relatives into words', () => {
  const family = familyOf(fixtureCardId('Tessa Venn'), cards, rows);
  expect(family.people.map(({ label }) => label).sort()).toEqual([
    'Isolde Venn',
    'Marten Venn',
    'Odile Venn',
    'Pim Venn',
    'Tessa Venn',
  ]);
  expect(family.links.every(({ label }) => label === null)).toBe(true);
  expect(family.rest).toContain('Odile Venn is grandmother to Tessa Venn.');
});

it('stops before the map gets too full, but keeps every direct relationship', () => {
  const star = Array.from({ length: 30 }, (_, n) => relate('a', `b${n}`));
  expect(neighbourhood('a', star)).toMatchObject({ steps: null });
  const chain = [...star, relate('b1', 'c1')];
  const near = neighbourhood('a', chain);
  expect(near.steps).toBe(1);
  expect(near.ids).toHaveLength(31);
  expect(neighbourhood('b1', chain).ids.length).toBeLessThanOrEqual(MAX_ON_MAP);
});

const expectReadable = ({ nodes, width, height }: MapDrawing) => {
  const boxes = nodes.map((node) => pointBoxes(node.at, node.name, node.look));
  boxes.forEach((own, i) => {
    for (const box of own) {
      expect(box.x).toBeGreaterThanOrEqual(-3);
      expect(box.x + box.w).toBeLessThanOrEqual(width + 3);
      expect(box.y + box.h).toBeLessThanOrEqual(height);
    }
    for (const other of boxes.slice(i + 1)) {
      expect(own.some((a) => other.some((b) => overlaps(a, b)))).toBe(false);
    }
  });
};

describe('layouts', () => {
  const people = (count: number) =>
    Array.from({ length: count }, (_, n) => ({
      id: `p${n}`,
      name: n % 3 === 0 ? `Bartholomew Longfellow ${n}` : `Ann ${n}`,
      label: 'Sworn companion',
    }));

  it.each([280, 350, 420])('keeps names apart on a phone with a drawing of %i px', (width) => {
    for (let count = 1; count <= 12; count += 1) {
      expectReadable(layoutAround({ id: 'me', name: 'Tessa Venn' }, people(count), width));
    }
  });

  it('leaves room for every word under the names', () => {
    const label = 'Bartholomew Longfellow: wants the hidden machine';
    const list = people(9).map((person) => ({ ...person, label }));
    const drawing = layoutAround({ id: 'me', name: 'Tessa Venn' }, list, 350);
    expectReadable(drawing);
    for (const { detail, look } of drawing.nodes.slice(1)) {
      expect(detail).toBe(label);
      expect(textSize(label, 14, look.maxWidth, 99).lines).toBe(look.extra);
    }
  });

  it('keeps names apart on the whole map and never moves people for another choice', () => {
    const list = people(MAX_ON_MAP);
    const links = list
      .slice(1)
      .map(({ id }, n) => ({ from: `p${Math.floor(n / 4)}`, to: id, label: 'ally' }));
    expectReadable(layoutWhole('p0', list, links));
    expect(placePeople([...list].reverse(), links)).toEqual(placePeople(list, links));
  });
});

it('writes the word on every line of the open person', () => {
  const people = [...new Set(rows.flatMap((row) => [row.fromCardId, row.toCardId]))].flatMap((id) => {
    const found = cards.get(id);
    return found ? [{ id, name: found.name }] : [];
  });
  const pairs = new Map(
    rows.map(({ fromCardId: from, toCardId: to, label }) => [
      [from, to].sort().join('|'),
      { from, to, label },
    ]),
  );
  for (const { id } of people) {
    const { lines } = layoutWhole(id, people, [...pairs.values()]);
    const own = lines.filter((line) => line.subject);
    expect(own.filter((line) => line.label === null)).toEqual([]);
    const lengths = own.flatMap(({ segments }) => segments.map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)));
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(10);
    expect(own.every(({ segments }) => segments.length > 0)).toBe(true);
  }
});

describe('view', () => {
  const frame = { width: 300, height: 300 };
  const content = { width: 900, height: 600 };

  it('shows the open person when not everything fits', () => {
    const view = fit(frame, content, { x: 450, y: 300 });
    expect(view.scale).toBe(0.75);
    expect(450 * view.scale + view.x).toBeCloseTo(150);
  });

  it('keeps the place under the fingers and never leaves the drawing', () => {
    const view = fit(frame, content, { x: 450, y: 300 });
    const next = zoomAt(view, 1.5, { x: 100, y: 80 }, frame, content);
    expect((100 - next.x) / next.scale).toBeCloseTo((100 - view.x) / view.scale);
    expect(keepInside({ x: 500, y: -9999, scale: 1 }, frame, content)).toEqual({ x: 0, y: -300, scale: 1 });
    expect(overflows(fit(content, frame, { x: 0, y: 0 }), content, frame)).toBe(false);
  });
});
