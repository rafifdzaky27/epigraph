import { type Card, newId, type Relationship } from '@epigraph/shared';
import { allOrds, fixtureCardId, tinyNovelRows } from '@epigraph/shared/fixtures/tiny-novel';
import { describe, expect, it } from 'vitest';
import { overlaps, textSize, textWidth } from '../../diagrams/geometry';
import { pointBoxes } from '../../diagrams/Node';
import { layoutAround, type MapDrawing } from './map-layout';
import { familyOf, relationsOf } from './relations';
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
    expect(labels('Odile Venn')['Tessa Venn']).toEqual(['Grandchild']);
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
  expect(family.rest).toContain('Odile Venn is a grandmother of Tessa Venn.');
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
      expectReadable(layoutAround({ id: 'me', name: 'Tessa Venn' }, people(count), { width, height: 500 }));
    }
  });

  it('leaves room for every word under the names', () => {
    const label = 'Bartholomew Longfellow: wants the hidden machine';
    const list = people(9).map((person) => ({ ...person, label }));
    const drawing = layoutAround({ id: 'me', name: 'Tessa Venn' }, list, { width: 350, height: 500 });
    expectReadable(drawing);
    for (const { detail, look } of drawing.nodes.slice(1)) {
      expect(detail).toBe(label);
      expect(textSize(label, 14, look.maxWidth, 99).lines).toBe(look.extra);
    }
  });

  it.each([
    ['tablet', 635, 496],
    ['upright tablet', 650, 700],
    ['laptop', 904, 586],
  ])('shows everybody on a %s at once', (_, width, height) => {
    for (let count = 1; count <= 24; count += 1) {
      const drawing = layoutAround({ id: 'me', name: 'Tessa Venn' }, people(count), { width, height });
      expectReadable(drawing);
      expect(drawing.nodes).toHaveLength(count + 1);
      expect(drawing.width).toBeLessThanOrEqual(width);
      if (count <= 10) expect(drawing.height).toBeLessThanOrEqual(height);
    }
  });

  it('makes a long name smaller instead of cutting it', () => {
    const name = 'Bartolomeus Quillfeatherly';
    const drawing = layoutAround({ id: 'me', name }, [{ id: 'you', name, label: 'Aunt' }], {
      width: 350,
      height: 500,
    });
    for (const { look } of drawing.nodes) {
      expect(textSize(name, look.size, look.maxWidth, 9).lines).toBe(2);
      expect(textWidth('Quillfeatherly', look.size)).toBeLessThanOrEqual(look.maxWidth);
    }
  });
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
